import { MISSIONS, type MissionDefinition } from '../missions/definitions';
import type { MissionResult } from '../missions/objectives';
import type { SaveData, Settings } from '../core/save';
import { SKINS, TRACER_COLORS } from '../entities/player';
import type { AudioSystem } from '../audio/audio';
import { arcDash, comboLabel, formatScore, formatTime, lowHealthPulse } from './hud';

export interface UICallbacks {
  onPlayMission(id: string): void;
  onPlayEndless(): void;
  onPlayDaily(): void;
  onResume(): void;
  onQuitToTitle(): void;
  onRestartMission(): void;
  onSettingsChanged(s: Settings): void;
  onSkinChanged(skin: number, tracer: number): void;
  onShareCopy(): Promise<void>;
  onShareDownload(): void;
  onShareX(): void;
  onTouchButton(action: 'fire' | 'focus' | 'boost' | 'dodge'): void;
  onPhotoExit(): void;
}

export interface HUDState {
  shieldFrac: number;
  hullFrac: number;
  focusFrac: number;
  ultimateFrac: number;
  comboTier: number;
  comboTimerFrac: number;
  score: number;
  objectiveText: string;
  objectiveProgress: number; // 0..1
  timeSec: number;
  energyFrac: number;
  focusActive: boolean;
  focusLocks: number;
  damageFlash: number; // 0..1 decaying in game layer
  time: number;
  enemyCount: number;
}

/** Full HTML/CSS overlay UI: loading, title, mission map, briefing, HUD,
 * pause, results + share card, settings, photo mode chrome, touch controls.
 * All transitions 200-400ms; every button hover/press has sound. */
export class UISystem {
  private root: HTMLDivElement;
  private audio: AudioSystem;
  private cb: UICallbacks;
  save: SaveData;
  private els = new Map<string, HTMLElement>();
  /** touch facade read by game input */
  touchState = { fire: false, focus: false, boost: false };
  private shareCanvas: HTMLCanvasElement | null = null;
  private lastScreenshot: HTMLCanvasElement | null = null;

  constructor(root: HTMLElement, audio: AudioSystem, save: SaveData, cb: UICallbacks) {
    this.audio = audio;
    this.cb = cb;
    this.save = save;
    this.root = document.createElement('div');
    this.root.id = 'ui-root';
    root.appendChild(this.root);
    this.build();
    this.bindSettings();
  }

  private el(id: string): HTMLElement {
    const e = this.els.get(id);
    if (!e) throw new Error(`missing ui element ${id}`);
    return e;
  }

  private mk(parent: HTMLElement, tag: string, cls: string, id?: string, html = ''): HTMLElement {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (id) {
      e.id = id;
      this.els.set(id, e);
    }
    if (html) e.innerHTML = html;
    parent.appendChild(e);
    return e;
  }

  private btn(parent: HTMLElement, label: string, cls: string, id: string, onClick: () => void): HTMLButtonElement {
    const b = this.mk(parent, 'button', `btn ${cls}`, id, label) as HTMLButtonElement;
    b.addEventListener('mouseenter', () => this.audio.uiHover());
    b.addEventListener('click', () => {
      this.audio.uiClick();
      onClick();
    });
    return b;
  }

  private build(): void {
    const R = this.root;

    // ----- loading
    const loading = this.mk(R, 'div', 'screen', 'screen-loading');
    this.mk(loading, 'div', 'load-logo', undefined, 'SKYBREAKER');
    this.mk(loading, 'div', 'load-sub', undefined, 'NEON CITY DEFENSE // VANTA PROTOCOL');
    const barWrap = this.mk(loading, 'div', 'load-bar-wrap');
    this.mk(barWrap, 'div', 'load-bar', 'load-bar-fill');
    this.mk(loading, 'div', 'load-tip', 'load-tip', 'Warming up the flight armor…');
    this.mk(loading, 'div', 'load-bar-text', 'load-pct', '0%');

    // ----- title
    const title = this.mk(R, 'div', 'screen hidden', 'screen-title');
    this.mk(title, 'div', 'title-eyebrow', undefined, 'ORIGINAL FLIGHT-ACTION // BROWSER EDITION');
    this.mk(title, 'div', 'title-logo', undefined, 'SKY<span>BREAKER</span>');
    this.mk(title, 'div', 'title-tag', undefined, 'The Sovereign is waking LEVIATHAN. You are the sky’s last line.');
    const menu = this.mk(title, 'div', 'title-menu');
    this.btn(menu, '▶ &nbsp;CONTINUE — SELECT MISSION', 'btn-primary btn-big', 'btn-to-missions', () => this.show('missions'));
    this.btn(menu, 'ENDLESS · LAST STAND', 'btn-ghost', 'btn-endless', () => this.cb.onPlayEndless());
    this.btn(menu, 'DAILY CHALLENGE', 'btn-ghost', 'btn-daily', () => this.cb.onPlayDaily());
    this.btn(menu, 'SETTINGS', 'btn-ghost', 'btn-to-settings-title', () => this.show('settings'));
    this.mk(title, 'div', 'title-foot', 'title-foot', '');
    this.mk(title, 'div', 'title-keys', undefined,
      'Mouse aim · WASD thrust · SHIFT boost · LMB fire · RMB Focus · Q Skybreaker · E dodge · ESC pause · P photo · R replay');

    // ----- mission select (city map)
    const missions = this.mk(R, 'div', 'screen hidden', 'screen-missions');
    this.mk(missions, 'div', 'screen-head', undefined, '<h2>MISSION MAP</h2><p>Neon City sectors — clear operations in order to advance.</p>');
    const mapWrap = this.mk(missions, 'div', 'mission-map');
    this.mk(mapWrap, 'div', 'map-grid');
    const nodePos = [
      { left: '12%', top: '62%' }, { left: '28%', top: '38%' }, { left: '46%', top: '56%' },
      { left: '62%', top: '30%' }, { left: '78%', top: '48%' }, { left: '88%', top: '66%' },
    ];
    MISSIONS.forEach((m, i) => {
      const node = this.mk(mapWrap, 'button', 'mission-node', `node-${m.id}`);
      node.style.left = nodePos[i]!.left;
      node.style.top = nodePos[i]!.top;
      node.innerHTML = `<span class="node-num">${m.codename}</span><span class="node-name">${m.name}</span><span class="node-stars" id="stars-${m.id}">☆☆☆</span><span class="node-rank" id="rank-${m.id}"></span>`;
      node.addEventListener('mouseenter', () => this.audio.uiHover());
      node.addEventListener('click', () => { this.audio.uiClick(); this.showBriefing(m); });
    });
    // SVG connector lines behind nodes
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'map-lines');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('preserveAspectRatio', 'none');
    const pts = nodePos.map((p) => `${parseFloat(p.left)},${parseFloat(p.top)}`);
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i]!.split(',').map(Number);
      const [x2, y2] = pts[i + 1]!.split(',').map(Number);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', String(x1)); line.setAttribute('y1', String(y1));
      line.setAttribute('x2', String(x2)); line.setAttribute('y2', String(y2));
      line.setAttribute('class', 'map-line');
      svg.appendChild(line);
    }
    mapWrap.insertBefore(svg, mapWrap.firstChild);
    const row = this.mk(missions, 'div', 'row-center');
    this.btn(row, '← TITLE', 'btn-ghost', 'btn-missions-back', () => this.show('title'));
    this.btn(row, 'LAST STAND (ENDLESS)', 'btn-ghost', 'btn-endless2', () => this.cb.onPlayEndless());
    this.btn(row, 'DAILY CHALLENGE', 'btn-ghost', 'btn-daily2', () => this.cb.onPlayDaily());
    this.btn(row, 'SETTINGS', 'btn-ghost', 'btn-to-settings-missions', () => this.show('settings'));

    // ----- briefing
    const briefing = this.mk(R, 'div', 'screen hidden dim', 'screen-briefing');
    const card = this.mk(briefing, 'div', 'brief-card panel');
    this.mk(card, 'div', 'brief-code', 'brief-code', 'OP-01');
    this.mk(card, 'h2', 'brief-name', 'brief-name', 'First Light');
    this.mk(card, 'p', 'brief-text', 'brief-text', '');
    this.mk(card, 'div', 'brief-obj', 'brief-obj', '');
    const stars = this.mk(card, 'div', 'brief-stars');
    this.mk(stars, 'div', 'brief-star', 'brief-star0', '☆');
    this.mk(stars, 'div', 'brief-star', 'brief-star1', '☆');
    this.mk(card, 'div', 'brief-teaches', 'brief-teaches', '');
    const brow = this.mk(card, 'div', 'row-center');
    this.btn(brow, '← MAP', 'btn-ghost', 'btn-brief-back', () => this.show('missions'));
    this.btn(brow, 'DEPLOY ▸', 'btn-primary btn-big', 'btn-deploy', () => {
      const card = document.querySelector('.brief-card') as HTMLElement | null;
      const id = card?.dataset['missionId'] ?? 'm1';
      this.cb.onPlayMission(id);
    });

    // ----- HUD
    const hud = this.mk(R, 'div', 'hud hidden', 'hud');
    // center reticle + arcs
    const center = this.mk(hud, 'div', 'hud-center');
    const svgHud = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svgHud.setAttribute('class', 'hud-arcs');
    svgHud.setAttribute('viewBox', '0 0 200 200');
    svgHud.innerHTML = `
      <circle class="arc-bg" cx="100" cy="100" r="62"/>
      <circle id="arc-shield" class="arc-shield" cx="100" cy="100" r="62"/>
      <circle id="arc-hull" class="arc-hull" cx="100" cy="100" r="52"/>
      <circle id="arc-ult" class="arc-ult" cx="100" cy="100" r="74"/>
      <circle id="arc-focus" class="arc-focus" cx="100" cy="100" r="74" stroke-dasharray="0 999"/>
    `;
    center.appendChild(svgHud);
    this.mk(center, 'div', 'reticle');
    this.mk(center, 'div', 'hud-combo', 'hud-combo', '');
    this.mk(center, 'div', 'hud-combo-bar-wrap', undefined, '<div id="hud-combo-bar"></div>');
    this.mk(center, 'div', 'hud-lockhint', 'hud-lockhint', '');
    // top-left: objective + timer
    const tl = this.mk(hud, 'div', 'hud-tl panel-lite');
    this.mk(tl, 'div', 'hud-obj-label', undefined, 'OBJECTIVE');
    this.mk(tl, 'div', 'hud-obj', 'hud-obj-text', '—');
    this.mk(tl, 'div', 'hud-bar-wrap', undefined, '<div id="hud-obj-bar"></div>');
    this.mk(tl, 'div', 'hud-meta', 'hud-meta', '');
    // top-right: score
    const tr = this.mk(hud, 'div', 'hud-tr');
    this.mk(tr, 'div', 'hud-score-label', undefined, 'SCORE');
    this.mk(tr, 'div', 'hud-score', 'hud-score', '0');
    this.mk(tr, 'div', 'hud-enemies', 'hud-enemies', '');
    // bottom-left: suit status text
    const bl = this.mk(hud, 'div', 'hud-bl panel-lite');
    this.mk(bl, 'div', 'hud-suit', 'hud-suit', 'SHIELD 100 · HULL 100');
    this.mk(bl, 'div', 'hud-energy-label', 'hud-energy', 'ENERGY');
    // bottom-right: focus/ult hints
    const br = this.mk(hud, 'div', 'hud-br');
    this.mk(br, 'div', 'hud-power', 'hud-power', '');
    this.mk(br, 'div', 'hud-hint', 'hud-hint', '');
    // kill feed + popups + damage numbers layer
    this.mk(hud, 'div', 'killfeed', 'killfeed');
    this.mk(hud, 'div', 'popups', 'popups');
    this.mk(hud, 'div', 'dmgnums', 'dmgnums');
    this.mk(hud, 'div', 'dmg-vignette', 'dmg-vignette');
    this.mk(hud, 'div', 'lowhp-vignette', 'lowhp-vignette');
    this.mk(hud, 'div', 'threat-arrows', 'threat-arrows');
    this.mk(hud, 'div', 'priority-brackets', 'priority-brackets');
    this.mk(hud, 'div', 'banner', 'hud-banner', '');
    this.mk(hud, 'div', 'tutorial', 'tutorial', '');
    this.mk(hud, 'div', 'center-msg', 'center-msg', '');
    // letterbox for cutscenes
    this.mk(hud, 'div', 'letterbox letterbox-top', 'letterbox-top');
    this.mk(hud, 'div', 'letterbox letterbox-bottom', 'letterbox-bottom');
    this.mk(hud, 'div', 'subtitle', 'subtitle', '');

    // ----- pause
    const pause = this.mk(R, 'div', 'screen hidden dim', 'screen-pause');
    const pcard = this.mk(pause, 'div', 'panel pause-card');
    this.mk(pcard, 'h2', 'pause-title', undefined, 'PAUSED');
    this.mk(pcard, 'p', 'pause-sub', 'pause-sub', '');
    this.btn(pcard, 'RESUME', 'btn-primary btn-big', 'btn-resume', () => this.cb.onResume());
    this.btn(pcard, 'RESTART MISSION', 'btn-ghost', 'btn-restart', () => this.cb.onRestartMission());
    this.btn(pcard, 'SETTINGS', 'btn-ghost', 'btn-pause-settings', () => this.show('settings'));
    this.btn(pcard, 'ABANDON TO TITLE', 'btn-ghost btn-danger', 'btn-quit', () => this.cb.onQuitToTitle());

    // ----- results
    const results = this.mk(R, 'div', 'screen hidden dim', 'screen-results');
    const rcard = this.mk(results, 'div', 'panel results-card');
    this.mk(rcard, 'div', 'results-code', 'results-code', 'OP-01 // COMPLETE');
    this.mk(rcard, 'h2', 'results-name', 'results-name', 'First Light');
    this.mk(rcard, 'div', 'results-stars', 'results-stars', '★★★');
    this.mk(rcard, 'div', 'results-rank', 'results-rank', 'S');
    this.mk(rcard, 'div', 'results-stats', 'results-stats', '');
    this.mk(rcard, 'div', 'results-share-img-wrap', undefined, '<canvas id="share-preview" width="600" height="338"></canvas>');
    const srow = this.mk(rcard, 'div', 'row-center');
    this.btn(srow, '⧉ COPY IMAGE', 'btn-ghost', 'btn-share-copy', () => void this.cb.onShareCopy());
    this.btn(srow, 'POST TO X', 'btn-primary', 'btn-share-x', () => this.cb.onShareX());
    this.btn(srow, 'DOWNLOAD PNG', 'btn-ghost', 'btn-share-dl', () => this.cb.onShareDownload());
    const rrow = this.mk(rcard, 'div', 'row-center');
    this.btn(rrow, '↻ REPLAY MISSION', 'btn-ghost', 'btn-results-replay', () => this.cb.onRestartMission());
    this.btn(rrow, 'MISSION MAP ▸', 'btn-primary btn-big', 'btn-results-map', () => this.show('missions'));
    this.btn(rrow, 'TITLE', 'btn-ghost', 'btn-results-title', () => this.cb.onQuitToTitle());

    // ----- settings
    const settings = this.mk(R, 'div', 'screen hidden dim', 'screen-settings');
    const scard = this.mk(settings, 'div', 'panel settings-card');
    this.mk(scard, 'h2', 'settings-title', undefined, 'SETTINGS');
    const rows: [string, string][] = [
      ['Quality', 'set-quality'], ['Difficulty', 'set-difficulty'], ['Sensitivity', 'set-sens'], ['Invert Y', 'set-inverty'],
      ['Master volume', 'set-vol-master'], ['Music volume', 'set-vol-music'], ['SFX volume', 'set-vol-sfx'],
      ['Reduce motion', 'set-reduce'], ['Colorblind threat color', 'set-colorblind'], ['Mute', 'set-mute'],
      ['Suit skin', 'set-skin'], ['Tracer color', 'set-tracer'],
    ];
    for (const [label, id] of rows) {
      const r = this.mk(scard, 'div', 'set-row');
      this.mk(r, 'label', 'set-label', undefined, label);
      if (id === 'set-quality') {
        const sel = document.createElement('select');
        sel.id = id; sel.className = 'set-input';
        for (const q of ['auto', 'low', 'medium', 'high', 'ultra']) {
          const o = document.createElement('option'); o.value = q; o.textContent = q.toUpperCase(); sel.appendChild(o);
        }
        r.appendChild(sel);
      } else if (id === 'set-difficulty') {
        const sel = document.createElement('select');
        sel.id = id; sel.className = 'set-input';
        for (const d of ['normal', 'hard']) {
          const o = document.createElement('option'); o.value = d; o.textContent = d === 'hard' ? 'HARD (UNLOCK: 12 STARS)' : 'NORMAL'; sel.appendChild(o);
        }
        r.appendChild(sel);
      } else if (id.startsWith('set-vol') || id === 'set-sens') {
        const inp = document.createElement('input');
        inp.id = id; inp.type = 'range'; inp.className = 'set-input';
        inp.min = id === 'set-sens' ? '0.4' : '0';
        inp.max = id === 'set-sens' ? '2' : '1';
        inp.step = '0.05';
        r.appendChild(inp);
      } else if (id === 'set-skin') {
        const sel = document.createElement('select');
        sel.id = id; sel.className = 'set-input';
        SKINS.forEach((s, i) => {
          const o = document.createElement('option'); o.value = String(i); o.textContent = s.name; sel.appendChild(o);
        });
        r.appendChild(sel);
      } else if (id === 'set-tracer') {
        const sel = document.createElement('select');
        sel.id = id; sel.className = 'set-input';
        const names = ['Cyan', 'Amber', 'Pink', 'Lime', 'Violet', 'White'];
        TRACER_COLORS.forEach((_, i) => {
          const o = document.createElement('option'); o.value = String(i); o.textContent = names[i] ?? String(i); sel.appendChild(o);
        });
        r.appendChild(sel);
      } else {
        const inp = document.createElement('input');
        inp.id = id; inp.type = 'checkbox'; inp.className = 'set-input check';
        r.appendChild(inp);
      }
      this.els.set(id, r.querySelector('.set-input') as HTMLElement);
    }
    const srow2 = this.mk(scard, 'div', 'row-center');
    this.btn(srow2, '← BACK', 'btn-ghost', 'btn-settings-back', () => this.showReturn());
    this.btn(srow2, 'RESET SAVE', 'btn-danger btn-ghost', 'btn-reset-save', () => {
      if (window.confirm('Erase all SKYBREAKER progress?')) {
        localStorage.removeItem('skybreaker-save-v1');
        window.location.reload();
      }
    });

    // ----- photo mode chrome
    const photo = this.mk(R, 'div', 'screen hidden photo-chrome', 'screen-photo');
    this.mk(photo, 'div', 'photo-hint', undefined,
      'PHOTO MODE — WASD move · mouse look · wheel zoom · P exit · S saves shot');

    // ----- click-to-play overlay
    const click = this.mk(R, 'div', 'click-overlay hidden', 'click-overlay');
    this.mk(click, 'div', 'click-card panel');
    const cc = click.firstElementChild as HTMLElement;
    this.mk(cc, 'div', 'click-title', undefined, 'CLICK TO FLY');
    this.mk(cc, 'p', 'click-sub', undefined, 'Pointer lock engages mouse flight. ESC pauses.');
    this.btn(cc, '▶ TAKE OFF', 'btn-primary btn-big', 'btn-click-play', () => {
      this.hideClickOverlay();
      this.cb.onResume();
    });

    // touch controls
    this.buildTouchControls(R);
  }

  private buildTouchControls(R: HTMLElement): void {
    const wrap = this.mk(R, 'div', 'touch-ui hidden', 'touch-ui');
    this.mk(wrap, 'div', 'touch-stick-base', 'touch-stick-base', '<div id="touch-stick-nub"></div>');
    const mkBtn = (label: string, id: string, action: 'fire' | 'focus' | 'boost' | 'dodge', cls: string) => {
      const b = this.mk(wrap, 'button', `touch-btn ${cls}`, id, label) as HTMLButtonElement;
      const down = (e: Event) => {
        e.preventDefault();
        this.audio.uiClick();
        if (action === 'fire') this.touchState.fire = true;
        if (action === 'focus') this.touchState.focus = true;
        if (action === 'boost') this.touchState.boost = true;
        if (action === 'dodge') this.cb.onTouchButton('dodge');
        b.classList.add('pressed');
      };
      const up = (e: Event) => {
        e.preventDefault();
        if (action === 'fire') this.touchState.fire = false;
        if (action === 'focus') this.touchState.focus = false;
        if (action === 'boost') this.touchState.boost = false;
        b.classList.remove('pressed');
      };
      b.addEventListener('touchstart', down, { passive: false });
      b.addEventListener('touchend', up, { passive: false });
      b.addEventListener('touchcancel', up, { passive: false });
      b.addEventListener('mousedown', down as EventListener);
      b.addEventListener('mouseup', up as EventListener);
    };
    mkBtn('FIRE', 'touch-fire', 'fire', 'touch-fire');
    mkBtn('FOCUS', 'touch-focus', 'focus', 'touch-focus');
    mkBtn('BOOST', 'touch-boost', 'boost', 'touch-boost');
    mkBtn('DODGE', 'touch-dodge', 'dodge', 'touch-dodge');
  }

  private settingsReturn: 'title' | 'missions' | 'pause' = 'title';

  private bindSettings(): void {
    const s = this.save.settings;
    const q = document.getElementById('set-quality') as HTMLSelectElement;
    const sens = document.getElementById('set-sens') as HTMLInputElement;
    const inv = document.getElementById('set-inverty') as HTMLInputElement;
    const vm = document.getElementById('set-vol-master') as HTMLInputElement;
    const vmu = document.getElementById('set-vol-music') as HTMLInputElement;
    const vs = document.getElementById('set-vol-sfx') as HTMLInputElement;
    const rm = document.getElementById('set-reduce') as HTMLInputElement;
    const cbx = document.getElementById('set-colorblind') as HTMLInputElement;
    const mute = document.getElementById('set-mute') as HTMLInputElement;
    const skin = document.getElementById('set-skin') as HTMLSelectElement;
    const tracer = document.getElementById('set-tracer') as HTMLSelectElement;
    const diff = document.getElementById('set-difficulty') as HTMLSelectElement;
    q.value = s.quality;
    diff.value = s.difficulty;
    sens.value = String(s.sensitivity);
    inv.checked = s.invertY;
    vm.value = String(s.volumeMaster);
    vmu.value = String(s.volumeMusic);
    vs.value = String(s.volumeSfx);
    rm.checked = s.reduceMotion;
    cbx.checked = s.colorblindThreats;
    mute.checked = s.muted;
    skin.value = String(this.save.skin);
    tracer.value = String(this.save.tracerColor);

    const fire = () => {
      const next: Settings = {
        quality: q.value as Settings['quality'],
        difficulty: diff.value as Settings['difficulty'],
        sensitivity: parseFloat(sens.value),
        invertY: inv.checked,
        volumeMaster: parseFloat(vm.value),
        volumeMusic: parseFloat(vmu.value),
        volumeSfx: parseFloat(vs.value),
        reduceMotion: rm.checked,
        colorblindThreats: cbx.checked,
        muted: mute.checked,
      };
      this.cb.onSettingsChanged(next);
      this.cb.onSkinChanged(parseInt(skin.value, 10), parseInt(tracer.value, 10));
      this.audio.uiClick();
    };
    for (const e of [q, diff, sens, inv, vm, vmu, vs, rm, cbx, mute, skin, tracer]) {
      e.addEventListener('change', fire);
      e.addEventListener('input', fire);
    }
  }

  show(screen: 'loading' | 'title' | 'missions' | 'briefing' | 'pause' | 'results' | 'settings' | 'photo' | 'hud' | 'none'): void {
    const map: Record<string, string> = {
      loading: 'screen-loading', title: 'screen-title', missions: 'screen-missions',
      briefing: 'screen-briefing', pause: 'screen-pause', results: 'screen-results',
      settings: 'screen-settings', photo: 'screen-photo', hud: 'hud',
    };
    for (const [k, id] of Object.entries(map)) {
      const e = document.getElementById(id);
      if (e) e.classList.toggle('hidden', k !== screen);
    }
    if (screen === 'settings') {
      // return target handled by caller via settingsReturn
    }
    if (screen === 'missions') this.refreshMissionMap();
    if (screen === 'title') this.refreshTitleFoot();
  }

  showSettings(from: 'title' | 'missions' | 'pause'): void {
    this.settingsReturn = from;
    this.show('settings');
  }

  private showReturn(): void {
    if (this.settingsReturn === 'pause') this.show('pause');
    else this.show(this.settingsReturn);
  }

  showBriefing(def: MissionDefinition): void {
    const card = this.el('screen-briefing').firstElementChild as HTMLElement;
    card.dataset['missionId'] = def.id;
    (document.getElementById('brief-code')!).textContent = `${def.codename} — ${def.teaches.toUpperCase()}`;
    (document.getElementById('brief-name')!).textContent = def.name;
    (document.getElementById('brief-text')!).textContent = def.briefing;
    (document.getElementById('brief-obj')!).textContent = `◆ ${def.objectiveText}`;
    (document.getElementById('brief-star0')!).textContent = `☆ ${def.starDescriptions[0]}`;
    (document.getElementById('brief-star1')!).textContent = `☆ ${def.starDescriptions[1]}`;
    (document.getElementById('brief-teaches')!).textContent = `Rank thresholds — B ${def.rankThresholds[0].toLocaleString()} · A ${def.rankThresholds[1].toLocaleString()} · S ${def.rankThresholds[2].toLocaleString()} · S+ ${def.rankThresholds[3].toLocaleString()}`;
    this.show('briefing');
  }

  refreshMissionMap(): void {
    let prevDone = true;
    for (const m of MISSIONS) {
      const stars = this.save.stars[m.id] ?? 0;
      const rank = this.save.bestRank[m.id] ?? '';
      const starEl = document.getElementById(`stars-${m.id}`);
      const rankEl = document.getElementById(`rank-${m.id}`);
      const node = document.getElementById(`node-${m.id}`);
      if (starEl) starEl.textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
      if (rankEl) rankEl.textContent = rank ? `RANK ${rank}` : '';
      if (node) {
        const locked = !prevDone;
        node.classList.toggle('locked', locked);
        (node as HTMLButtonElement).disabled = locked;
      }
      if (stars < 1) prevDone = false;
    }
  }

  refreshTitleFoot(): void {
    const el = document.getElementById('title-foot');
    if (!el) return;
    const totalStars = Object.values(this.save.stars).reduce((a, b) => a + b, 0);
    el.textContent =
      `★ ${totalStars}/18 · TOTAL SCORE ${formatScore(this.save.totalScore)} · BEST COMBO x${this.save.highestCombo}` +
      (this.save.endlessUnlocked ? ' · LAST STAND UNLOCKED' : ' · Clear Mission 2 to unlock Last Stand');
  }

  setLoading(pct: number, tip: string): void {
    (document.getElementById('load-bar-fill') as HTMLElement).style.width = `${Math.round(pct * 100)}%`;
    (document.getElementById('load-pct')!).textContent = `${Math.round(pct * 100)}%`;
    (document.getElementById('load-tip')!).textContent = tip;
  }

  showClickOverlay(): void {
    document.getElementById('click-overlay')?.classList.remove('hidden');
  }

  hideClickOverlay(): void {
    document.getElementById('click-overlay')?.classList.add('hidden');
  }

  setTouchVisible(on: boolean): void {
    document.getElementById('touch-ui')?.classList.toggle('hidden', !on);
  }

  updateStickVisual(x: number, y: number, active: boolean): void {
    const base = document.getElementById('touch-stick-base');
    const nub = document.getElementById('touch-stick-nub');
    if (!base || !nub) return;
    base.classList.toggle('active', active);
    nub.style.transform = `translate(calc(-50% + ${x * 34}px), calc(-50% + ${y * 34}px))`;
  }

  showResults(def: MissionDefinition, result: MissionResult, statsText: string, shareCanvas: HTMLCanvasElement): void {
    this.shareCanvas = shareCanvas;
    (document.getElementById('results-code')!).textContent =
      `${def.codename} // ${result.completed ? 'COMPLETE' : 'INCOMPLETE'}`;
    (document.getElementById('results-name')!).textContent = def.name;
    const starsEl = document.getElementById('results-stars')!;
    starsEl.textContent = '★'.repeat(result.stars) + '☆'.repeat(3 - result.stars);
    starsEl.className = `results-stars stars-${result.stars}`;
    (document.getElementById('results-rank')!).textContent = result.rank;
    (document.getElementById('results-stats')!).innerHTML = statsText;
    const prev = document.getElementById('share-preview') as HTMLCanvasElement;
    const pg = prev.getContext('2d');
    if (pg) pg.drawImage(shareCanvas, 0, 0, prev.width, prev.height);
    this.show('results');
  }

  get shareCardCanvas(): HTMLCanvasElement | null {
    return this.shareCanvas;
  }

  setLastScreenshot(c: HTMLCanvasElement): void {
    this.lastScreenshot = c;
  }

  get lastScreenshotCanvas(): HTMLCanvasElement | null {
    return this.lastScreenshot;
  }

  showPause(sub: string): void {
    (document.getElementById('pause-sub')!).textContent = sub;
    this.show('pause');
  }

  setLetterbox(on: boolean): void {
    for (const id of ['letterbox-top', 'letterbox-bottom']) {
      document.getElementById(id)?.classList.toggle('on', on);
    }
  }

  setSubtitle(text: string): void {
    const el = document.getElementById('subtitle');
    if (el) {
      el.textContent = text;
      el.classList.toggle('hidden', !text);
    }
  }

  banner(text: string, sub = ''): void {
    const el = document.getElementById('hud-banner')!;
    el.innerHTML = text + (sub ? `<div class="banner-sub">${sub}</div>` : '');
    el.classList.remove('show');
    void el.offsetWidth; // restart animation
    el.classList.add('show');
  }

  centerMsg(text: string, sub = ''): void {
    const el = document.getElementById('center-msg')!;
    el.innerHTML = text + (sub ? `<div class="center-sub">${sub}</div>` : '');
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  tutorial(text: string): void {
    const el = document.getElementById('tutorial')!;
    el.textContent = text;
    el.classList.toggle('hidden', !text);
  }

  killFeedEntry(text: string, cls = ''): void {
    const feed = document.getElementById('killfeed')!;
    const div = document.createElement('div');
    div.className = `feed-item ${cls}`;
    div.textContent = text;
    feed.appendChild(div);
    window.setTimeout(() => div.classList.add('fade'), 2600);
    window.setTimeout(() => div.remove(), 3200);
    while (feed.children.length > 5) feed.firstElementChild?.remove();
  }

  damageNumber(world: { x: number; y: number }, text: string, cls = ''): void {
    const layer = document.getElementById('dmgnums')!;
    const div = document.createElement('div');
    div.className = `dmgnum ${cls}`;
    div.textContent = text;
    div.style.left = `${world.x}px`;
    div.style.top = `${world.y}px`;
    layer.appendChild(div);
    window.setTimeout(() => div.remove(), 900);
  }

  comboPopup(text: string, cls = ''): void {
    const layer = document.getElementById('popups')!;
    const div = document.createElement('div');
    div.className = `popup ${cls}`;
    div.textContent = text;
    layer.appendChild(div);
    window.setTimeout(() => div.remove(), 1100);
  }

  /** Per-frame HUD refresh. Cheap DOM writes only when values change (approx). */
  updateHUD(s: HUDState, threatArrowsHtml: string, bracketsHtml: string): void {
  const shieldArc = document.getElementById('arc-shield') as unknown as SVGCircleElement;
    const hullArc = document.getElementById('arc-hull') as unknown as SVGCircleElement;
    const ultArc = document.getElementById('arc-ult') as unknown as SVGCircleElement;
    const circumference = 2 * Math.PI * 62;
    if (shieldArc) {
      shieldArc.setAttribute('stroke-dasharray', `${arcDash(s.shieldFrac, circumference)} ${circumference}`);
      shieldArc.style.opacity = s.shieldFrac > 0.02 ? '1' : '0.25';
    }
    if (hullArc) {
      hullArc.setAttribute('stroke-dasharray', `${arcDash(s.hullFrac, 2 * Math.PI * 52)} ${2 * Math.PI * 52}`);
    }
    if (ultArc) {
      const ready = s.ultimateFrac >= 1;
      ultArc.setAttribute('stroke-dasharray', `${arcDash(s.ultimateFrac, 2 * Math.PI * 74)} ${2 * Math.PI * 74}`);
      ultArc.classList.toggle('ult-ready', ready);
    }

    const comboEl = document.getElementById('hud-combo')!;
    const label = comboLabel(s.comboTier, s.comboTimerFrac);
    comboEl.textContent = label;
    comboEl.className = `hud-combo tier-${s.comboTier}${s.comboTimerFrac < 0.25 && s.comboTimerFrac > 0 ? ' combo-warn' : ''}`;
    (document.getElementById('hud-combo-bar') as HTMLElement).style.width = `${Math.round(s.comboTimerFrac * 100)}%`;

    (document.getElementById('hud-score') as HTMLElement).textContent = formatScore(s.score);
    (document.getElementById('hud-obj-text') as HTMLElement).textContent = s.objectiveText;
    (document.getElementById('hud-obj-bar') as HTMLElement).style.width = `${Math.round(Math.min(1, s.objectiveProgress) * 100)}%`;
    (document.getElementById('hud-meta') as HTMLElement).textContent =
      `TIME ${formatTime(s.timeSec)} · HOSTILES ${s.enemyCount}`;
    (document.getElementById('hud-enemies') as HTMLElement).textContent =
      s.focusActive ? `FOCUS LOCKED ${s.focusLocks}/4 — release LMB to fire` : '';
    (document.getElementById('hud-suit') as HTMLElement).textContent =
      `SHIELD ${Math.round(s.shieldFrac * 100)} · HULL ${Math.round(s.hullFrac * 100)}`;
    (document.getElementById('hud-energy') as HTMLElement).textContent =
      `ENERGY ${'▮'.repeat(Math.round(s.energyFrac * 10))}${'▯'.repeat(10 - Math.round(s.energyFrac * 10))}`;
    (document.getElementById('hud-power') as HTMLElement).innerHTML =
      `<span class="${s.focusFrac < 0.18 ? 'power-low' : ''}">FOCUS ${Math.round(s.focusFrac * 100)}%</span>` +
      `<span class="${s.ultimateFrac >= 1 ? 'power-ready' : ''}">SKYBREAKER ${s.ultimateFrac >= 1 ? 'READY [Q]' : Math.round(s.ultimateFrac * 100) + '%'}</span>`;
    (document.getElementById('hud-hint') as HTMLElement).textContent = s.focusFrac < 0.18 && !s.focusActive
      ? 'Kill Priority Threats to refill Focus'
      : '';

    const dmg = document.getElementById('dmg-vignette') as HTMLElement;
    dmg.style.opacity = String(Math.min(0.85, s.damageFlash));
    const low = document.getElementById('lowhp-vignette') as HTMLElement;
    low.style.opacity = String(lowHealthPulse(s.hullFrac, s.time));

    const arrows = document.getElementById('threat-arrows');
    if (arrows && arrows.innerHTML !== threatArrowsHtml) arrows.innerHTML = threatArrowsHtml;
    const brackets = document.getElementById('priority-brackets');
    if (brackets && brackets.innerHTML !== bracketsHtml) brackets.innerHTML = bracketsHtml;

    const lockHint = document.getElementById('hud-lockhint') as HTMLElement;
    lockHint.textContent = s.focusActive
      ? `click targets to lock (${s.focusLocks}/4) · release to fire`
      : '';
    lockHint.classList.toggle('hidden', !s.focusActive);
  }
}
