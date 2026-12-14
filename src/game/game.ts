import * as THREE from 'three';
import { Renderer3D } from '../render/renderer';
import { configFor, detectTier, benchmarkTier, type QualityTier } from '../render/quality';
import { City } from '../world/city';
import { LightingRig } from '../world/lighting';
import { Player, SKINS, TRACER_COLORS } from '../entities/player';
import { EnemyPool, type Enemy } from '../entities/enemies/enemy';
import { ENEMY_CONFIG } from '../entities/enemies/config';
import { ProjectileSystem } from '../entities/projectiles';
import { VFXSystem } from '../systems/vfx';
import { SpatialHash } from '../systems/spatialhash';
import { CameraDirector } from '../systems/cameradirector';
import { CombatSystem, type KillResult } from '../systems/combat';
import { GameClock } from '../core/time';
import { InputSystem } from '../core/input';
import { RNG, dailySeed } from '../core/rng';
import { SaveSystem, type Settings } from '../core/save';
import { MissionRunner } from '../missions/runner';
import { missionById, type MissionDefinition } from '../missions/definitions';
import { missionResult, evaluateMission, type MissionStats } from '../missions/objectives';
import { Leviathan, type LeviathanPhase } from '../entities/boss/leviathan';
import { Sovereign } from '../entities/boss/sovereign';
import { AudioSystem } from '../audio/audio';
import { UISystem, type HUDState } from '../ui/ui';
import { buildShareCard, copyShareCard, downloadShareCard, xIntentUrl } from '../share/sharecard';
import { ReplayRecorder } from '../share/replay';
import { offscreenAngle } from '../ui/hud';

type GameMode = 'title' | 'mission' | 'endless' | 'daily' | 'paused' | 'results' | 'photo' | 'replay' | 'cutscene';
type Difficulty = 'normal' | 'hard';

interface Shuttle {
  group: THREE.Group;
  pos: THREE.Vector3;
  alive: boolean;
  hp: number;
  speed: number;
  pathT: number;
}

const WORLD = { minY: 6, maxY: 240, radius: 620, extent: 560 };

export interface DailyModifier {
  name: string;
  desc: string;
  thrustMul?: number;
  boostMul?: number;
  gravity?: number;
  dmgMul?: number;
  hullMul?: number;
  swarmMul?: number;
  scoreMul?: number;
  enemyDmg?: number;
  focusMul?: number;
}

export const DAILY_MODIFIERS: DailyModifier[] = [
  { name: 'Low Gravity', desc: 'Flight drifts further; boost lasts longer.', thrustMul: 1.35, boostMul: 1.5, gravity: -0.3 },
  { name: 'Glass Cannon', desc: 'You deal double damage but hull breaks fast.', dmgMul: 2, hullMul: 0.55 },
  { name: 'Swarm Day', desc: 'Three times the swarmers. Good luck.', swarmMul: 3 },
  { name: 'Golden Hour', desc: 'Priority Threats pay triple score.', scoreMul: 3 },
  { name: 'Heavy Sky', desc: 'Denser fire, but Focus refills twice as fast.', enemyDmg: 1.3, focusMul: 2 },
];

export class Game {
  private renderer: Renderer3D;
  private city = new City();
  private lighting: LightingRig;
  private player: Player;
  private enemies = new EnemyPool();
  private projectiles = new ProjectileSystem();
  private vfx = new VFXSystem();
  private cameraDir: CameraDirector;
  private clock = new GameClock();
  private input = new InputSystem();
  private combat: CombatSystem;
  private spatial = new SpatialHash(26);
  private audio = new AudioSystem();
  private ui: UISystem;
  private save = new SaveSystem();
  private recorder = new ReplayRecorder();

  private mode: GameMode = 'title';
  private pausedFrom: GameMode = 'mission';
  private missionDef: MissionDefinition | null = null;
  private runner: MissionRunner | null = null;
  private difficulty: Difficulty = 'normal';
  private endlessWave = 0;
  private endlessTimer = 0;
  private endlessDifficulty = 1;
  private dailyModifier = DAILY_MODIFIERS[0]!;
  private dailyRng: RNG | null = null;

  private leviathan = new Leviathan();
  private sovereign = new Sovereign();
  private levPhase: LeviathanPhase = 1;
  private levActive = false;
  private sovActive = false;
  private levShootTimer = 3;
  private levSpawnTimer = 5;
  private levSweepTimer = 6;
  private finaleCollapseAt: number[] = [];
  private finaleStage = 0;
  private cutsceneQueue: { text: string; dur: number }[] = [];
  private cutsceneTimer = 0;

  private shuttles: Shuttle[] = [];
  private civilianZone = new THREE.Vector3(0, 30, 320);
  private zoneMarker: THREE.Mesh | null = null;
  private evacRoute: THREE.Vector3[] = [];

  private elapsed = 0;
  private missionTime = 0;
  private damageFlash = 0;
  private chromaPulse = 0;
  private bloomBoost = 0;
  private heartbeatTimer = 0;
  private raf = 0;
  private lastNow = performance.now();
  private debugOn = false;
  private debugEl: HTMLDivElement | null = null;
  private fireHeldPrev = false;
  private focusHeldPrev = false;
  private tutorialStage = 0;
  private endlessScoreAtWaveStart = 0;
  private deathsThisMission = 0;
  private lastStatsSnapshot: MissionStats | null = null;
  private enemyEvents = {
    onShoot: (origin: THREE.Vector3, dir: THREE.Vector3, damage: number) => {
      this.projectiles.fireBolt(origin, dir, 95, damage * this.enemyDamageMul(), 0xff5a3c);
      this.audio.enemyShoot();
    },
    onBeam: (origin: THREE.Vector3, target: THREE.Vector3, damage: number) => {
      // Lancer beam: instant damage if player near the line; telegraph was shown while charging
      const distToLine = this.distancePointToSegment(this.player.position, origin, target);
      if (distToLine < 3.2) this.damagePlayer(damage, origin);
      this.projectiles.startBeam(origin, new THREE.Vector3().subVectors(target, origin).normalize(), origin.distanceTo(target), 0.25);
      this.vfx.burstSparks(target, 14, new THREE.Color(0xff6655), 18, 0.4);
      this.audio.enemyShoot();
      window.setTimeout(() => this.projectiles.stopBeam(), 260);
    },
    onLaserTelegraph: (_from: THREE.Object3D) => {
      // handled via enemy core glow + HUD warning in render loop
    },
    onExplosion: (at: THREE.Vector3, scale: number) => {
      this.vfx.explode(at, scale, scale > 1.4);
    },
    onCivilianThreat: () => undefined,
  };

  constructor(canvas: HTMLCanvasElement) {
    const tier = this.resolveTier();
    this.renderer = new Renderer3D(canvas, tier);
    this.renderer.scene.background = new THREE.Color(0x0a1626);
    this.lighting = new LightingRig(configFor(tier).shadowMap);
    this.player = new Player({
      skin: this.save.data.skin,
      rollSpeed: 1, boostSpeed: 58, cruiseSpeed: 26,
      invertY: this.save.data.settings.invertY,
      sensitivity: this.save.data.settings.sensitivity,
    });
    this.cameraDir = new CameraDirector(this.renderer.camera);

    this.combat = new CombatSystem(this.clock, {
      onKill: (r) => this.handleKill(r),
      onHitEnemy: (_e, pos) => {
        this.vfx.burstSparks(pos, 5, new THREE.Color(0xffcc88), 12, 0.3);
        this.audio.hit();
      },
      onShieldHit: (bearer, pos) => {
        this.vfx.burstSparks(pos, 10, new THREE.Color(0xffb340), 14, 0.4);
        this.audio.shieldHit();
        this.chromaPulse = Math.max(this.chromaPulse, 0.4);
        if (bearer && !bearer.shieldActive) {
          this.addStat((s) => { s.domesBroken++; });
          this.ui.killFeedEntry('SHIELD DOME BROKEN', 'gold');
          this.ui.comboPopup('DOME DOWN', 'tier');
          this.clock.slowmo(0.3, 0.35);
        }
      },
      onPlayerDamaged: () => undefined,
      onTierUp: (tier) => {
        this.audio.tierUp(tier);
        const names = ['', 'COMBO x2', 'COMBO x4', 'UNSTOPPABLE'];
        this.ui.comboPopup(names[tier] ?? '', 'tier');
      },
      onFocusKillChain: (count) => {
        if (count >= 2) this.addStat((s) => { s.focusMultiKills++; });
      },
    });

    this.difficulty = this.save.data.settings.difficulty === 'hard' && this.save.data.unlockedHard ? 'hard' : 'normal';

    // world assembly
    this.renderer.scene.add(this.leviathan.group);
    this.leviathan.group.visible = false;
    this.renderer.scene.add(this.city.group);
    this.renderer.scene.add(this.lighting.group);
    this.renderer.scene.add(this.player.group);
    this.renderer.scene.add(this.enemies.group);
    this.renderer.scene.add(this.projectiles.group);
    this.renderer.scene.add(this.vfx.group);
    this.city.build({ seed: 'neon-city-prime', detail: configFor(tier).cityDetail, extent: WORLD.extent, streetWidth: 46 });

    // audio + input
    this.audio.init();
    this.applySettings(this.save.data.settings);
    this.input.attach(canvas);
    this.input.onFirstInteraction = () => {
      this.audio.resume();
    };
    canvas.addEventListener('click', () => {
      this.audio.resume();
      if (this.mode === 'mission' || this.mode === 'endless' || this.mode === 'daily') {
        if (!this.input.usingPointerLock && !this.isTouchDevice()) this.input.requestPointerLock(canvas);
      }
    });

    // UI
    this.ui = new UISystem(document.getElementById('app')!, this.audio, this.save.data, {
      onPlayMission: (id) => this.startMission(id),
      onPlayEndless: () => this.startEndless(),
      onPlayDaily: () => this.startDaily(),
      onResume: () => this.resumeGame(),
      onQuitToTitle: () => this.quitToTitle(),
      onRestartMission: () => this.restartMission(),
      onSettingsChanged: (s) => this.applySettings(s),
      onSkinChanged: (skin, tracer) => {
        this.save.data.skin = skin;
        this.save.data.tracerColor = tracer;
        this.player.setSkin(skin);
        this.save.persist();
      },
      onShareCopy: async () => {
        const c = this.ui.shareCardCanvas;
        if (c) {
          const ok = await copyShareCard(c);
          this.ui.killFeedEntry(ok ? 'SHARE IMAGE COPIED' : 'COPY BLOCKED — USE DOWNLOAD', ok ? 'gold' : '');
        }
      },
      onShareDownload: () => {
        const c = this.ui.shareCardCanvas;
        if (c) downloadShareCard(c, `skybreaker-${this.missionDef?.id ?? 'mission'}.png`);
      },
      onShareX: () => {
        const url = window.location.href.split('#')[0]!;
        const text = this.missionDef
          ? `I just scored ${this.combat.score.toLocaleString()} on ${this.missionDef.name} in SKYBREAKER — defending Neon City as VANTA. Priority Threats down.`
          : 'SKYBREAKER — defending Neon City as VANTA.';
        window.open(xIntentUrl(text, url), '_blank', 'noopener');
      },
      onTouchButton: (a) => {
        if (a === 'dodge' && this.mode === 'mission') this.player.dodge(this.input.state.strafe >= 0 ? 1 : -1);
      },
      onPhotoExit: () => this.exitPhotoMode(),
    });
    this.ui.showSettings.bind(this.ui);
    // wire settings-from-pause/title return properly
    document.getElementById('btn-to-settings-title')?.addEventListener('click', () => this.ui.showSettings('title'));
    document.getElementById('btn-to-settings-missions')?.addEventListener('click', () => this.ui.showSettings('missions'));
    document.getElementById('btn-pause-settings')?.addEventListener('click', () => this.ui.showSettings('pause'));
    document.getElementById('btn-to-missions')?.addEventListener('click', () => this.ui.show('missions'));
    document.getElementById('btn-endless')?.addEventListener('click', () => { /* handled by cb */ });
    document.getElementById('btn-missions-back')?.addEventListener('click', () => this.audio.uiBack());

    this.debugEl = document.createElement('div');
    this.debugEl.id = 'debug-hud';
    this.debugEl.classList.add('hidden');
    document.getElementById('app')!.appendChild(this.debugEl);

    this.player.reset(new THREE.Vector3(0, Math.max(60, this.city.clearHeightAt(0, 60, 240)), 240), 0);
    // title flyover
    this.cameraDir.resetFlyover();
    this.ui.show('loading');
    this.ui.setTouchVisible(this.isTouchDevice());
    if (this.isTouchDevice()) this.ui.setTouchVisible(true);

    window.addEventListener('resize', () => this.renderer.resize());
    // Losing pointer lock (Esc) during gameplay pauses — with a grace window
    // so the initial lock request isn't mistaken for an unlock.
    let hadLock = false;
    document.addEventListener('pointerlockchange', () => {
      const locked = !!document.pointerLockElement;
      if (locked) {
        hadLock = true;
        return;
      }
      const inGameMode = this.mode === 'mission' || this.mode === 'endless' || this.mode === 'daily';
      if (hadLock && inGameMode && !this.isTouchDevice()) {
        hadLock = false;
        this.pauseGame();
      }
    });

    this.setupCivilianZone();
    void this.bootSequence();
  }

  private isTouchDevice(): boolean {
    return 'ontouchstart' in window || navigator.maxTouchPoints > 2;
  }

  private resolveTier(): QualityTier {
    const pref = this.save.data.settings.quality;
    if (pref === 'auto') {
      const gl = (document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl')) as WebGLRenderingContext | null;
      return gl ? benchmarkTier(gl) : detectTier();
    }
    return pref;
  }

  private async bootSequence(): Promise<void> {
    const tips = [
      'VANTA flight armor online — carrier catapult primed…',
      'Threat Lock calibrated. Red brackets mean business.',
      'Focus mode drains slow — kill Priority Threats to refill.',
      'LEVIATHAN seismic signature rising in the harbor…',
      'Neon City weather: smoke, embers, lightning. Fly safe.',
    ];
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      this.ui.setLoading(i / steps, tips[Math.floor((i / steps) * tips.length)] ?? tips[0]!);
      await new Promise((r) => setTimeout(r, 55));
    }
    this.ui.show('title');
    this.ui.refreshMissionMap();
    this.ui.refreshTitleFoot();
    this.mode = 'title';
  }

  private applySettings(s: Settings): void {
    this.save.data.settings = s;
    this.save.persist();
    this.audio.setVolumes(s.volumeMaster, s.volumeMusic, s.volumeSfx, s.muted);
    this.player.setConfig({ invertY: s.invertY, sensitivity: s.sensitivity });
    document.body.classList.toggle('colorblind-threats', s.colorblindThreats);
    const tier = s.quality === 'auto' ? this.resolveTier() : s.quality;
    this.renderer.applyTier(tier);
    this.vfx.setBudget(configFor(tier).particles);
    this.lighting.moon.castShadow = configFor(tier).shadowMap > 0;
  }

  private setupCivilianZone(): void {
    const mat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.85 });
    this.zoneMarker = new THREE.Mesh(new THREE.TorusGeometry(16, 0.5, 8, 32), mat);
    this.zoneMarker.rotation.x = Math.PI / 2;
    this.zoneMarker.position.copy(this.civilianZone);
    this.zoneMarker.visible = false;
    this.renderer.scene.add(this.zoneMarker);
    // evac route: east-west canyon
    this.evacRoute = [
      new THREE.Vector3(-420, 34, 0),
      new THREE.Vector3(-140, 30, 0),
      new THREE.Vector3(140, 30, 0),
      new THREE.Vector3(420, 34, 0),
    ];
  }

  // ================= flow =================

  startMission(id: string): void {
    this.audio.resume();
    const def = missionById(id);
    this.missionDef = def;
    this.mode = 'mission';
    this.resetCombatEnv(def);
    this.runner = new MissionRunner(def, `mission-${id}-${this.difficulty}`);
    this.runner.start();
    this.runner.onObjectiveChanged = () => undefined;
    this.runner.onComplete = () => this.completeMission(false);
    this.ui.show('hud');
    this.enterGameplay(def.objectiveText);
    this.ui.banner(def.name.toUpperCase(), def.codename);
    this.audio.missionComplete();
    this.setupMissionSpecials(def);
    if (def.bossMission === 'leviathan') this.startLeviathan(1);
    if (def.bossMission === 'sovereign') this.startSovereignDuel();
    this.requestLockSoon();
  }

  private startEndless(): void {
    this.audio.resume();
    this.missionDef = missionById('m2'); // for share/misc text reuse
    this.mode = 'endless';
    this.resetCombatEnv(this.missionDef);
    this.endlessWave = 0;
    this.endlessDifficulty = 1;
    this.endlessTimer = 3;
    this.ui.show('hud');
    this.enterGameplay('LAST STAND — survive the waves');
    this.ui.banner('LAST STAND', 'ENDLESS WAVES');
    this.requestLockSoon();
  }

  private startDaily(): void {
    this.audio.resume();
    const seed = dailySeed();
    this.dailyRng = new RNG(seed);
    const idx = this.dailyRng.int(0, DAILY_MODIFIERS.length - 1);
    this.dailyModifier = DAILY_MODIFIERS[idx]!;
    this.missionDef = missionById('m2');
    this.mode = 'daily';
    this.resetCombatEnv(this.missionDef, seed);
    this.endlessWave = 0;
    this.endlessDifficulty = 1.15;
    this.endlessTimer = 3;
    this.ui.show('hud');
    this.enterGameplay(`DAILY — ${this.dailyModifier.name}`);
    this.ui.banner('DAILY CHALLENGE', this.dailyModifier.name.toUpperCase());
    this.ui.centerMsg(this.dailyModifier.name, this.dailyModifier.desc);
    this.requestLockSoon();
  }

  private resetCombatEnv(def: MissionDefinition, seed?: string): void {
    void seed;
    this.combat.reset();
    this.enemies.clear();
    this.player.reset(new THREE.Vector3(0, Math.max(58, this.city.clearHeightAt(0, 58, 250)), 250), 0);
    this.cameraDir.mode = 'chase';
    this.cameraDir.camera.position.set(0, 66, 275);
    this.missionTime = 0;
    this.deathsThisMission = 0;
    this.damageFlash = 0;
    this.finallyResetBosses();
    this.shuttles = [];
    this.levPhase = 1;
    this.finaleStage = 0;
    this.finaleCollapseAt = [];
    this.cutsceneQueue = [];
    this.tutorialStage = this.save.data.seenTutorial ? 99 : 0;
    if (def.id === 'm3' && def.evacShuttles) this.spawnShuttles(def.evacShuttles);
    if (this.zoneMarker) this.zoneMarker.visible = def.id === 'm4' || !!def.civilianZone;
    this.ui.setLetterbox(false);
    this.ui.setSubtitle('');
    this.recorder.clear();
    // apply daily modifiers to player baseline (reset in depart)
    const mod = this.currentModifier();
    this.player.hullMax = 100 * ((mod as { hullMul?: number }).hullMul ?? 1);
    this.player.hull = this.player.hullMax;
  }

  private finallyResetBosses(): void {
    this.levActive = false;
    this.sovActive = false;
    this.leviathan.group.visible = false;
    this.sovereign.kill();
    this.lighting.setCoreGlow(0);
  }

  private enterGameplay(objective: string): void {
    this.ui.tutorial('');
    if (this.tutorialStage === 0 && this.missionDef?.id === 'm1') {
      this.ui.tutorial('Mouse = steer · WASD = thrust · Hold SHIFT to boost');
    }
    void objective;
  }

  private requestLockSoon(): void {
    if (this.isTouchDevice()) return;
    const canvas = document.getElementById('gl') as HTMLCanvasElement | null;
    if (canvas && !document.pointerLockElement) {
      window.setTimeout(() => {
        if (this.mode === 'mission' || this.mode === 'endless' || this.mode === 'daily') {
          canvas.requestPointerLock?.();
        }
      }, 350);
    }
  }

  private resumeGame(): void {
    if (this.mode !== 'paused') {
      this.ui.show('hud');
      return;
    }
    this.mode = this.pausedFrom;
    this.ui.show('hud');
    this.audio.resume();
    this.requestLockSoon();
  }

  private pauseGame(): void {
    if (this.mode === 'mission' || this.mode === 'endless' || this.mode === 'daily') {
      this.pausedFrom = this.mode;
      this.mode = 'paused';
      this.input.exitPointerLock();
      this.ui.showPause(`${this.missionDef?.name ?? 'Last Stand'} — ${this.mode === 'paused' ? '' : ''}Score ${this.combat.score.toLocaleString()}`);
      this.audio.uiBack();
    }
  }

  private quitToTitle(): void {
    this.mode = 'title';
    this.finallyResetBosses();
    this.enemies.clear();
    this.projectiles.stopBeam();
    this.shuttles.forEach((s) => this.renderer.scene.remove(s.group));
    this.shuttles = [];
    this.clock.pin(null);
    this.ui.show('title');
    this.ui.refreshTitleFoot();
    this.ui.refreshMissionMap();
    this.cameraDir.resetFlyover();
    this.input.exitPointerLock();
  }

  private restartMission(): void {
    if (this.mode === 'endless') { this.startEndless(); return; }
    if (this.mode === 'daily') { this.startDaily(); return; }
    if (this.missionDef) this.startMission(this.missionDef.id);
  }

  // ================= mission specials =================
  private spawnShuttles(count: number): void {
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      const hull = new THREE.MeshStandardMaterial({ color: 0x8a6d2b, metalness: 0.6, roughness: 0.4, emissive: 0x22d3ee, emissiveIntensity: 0.5 });
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(2.2, 7, 6, 14), hull);
      body.rotation.x = Math.PI / 2;
      g.add(body);
      const win = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1, 3), new THREE.MeshBasicMaterial({ color: 0xffd58a }));
      win.position.set(0, 1.4, -1);
      g.add(win);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), new THREE.MeshBasicMaterial({ color: 0x34d399 }));
      beacon.position.set(0, 2.6, 1);
      g.add(beacon);
      const start = this.evacRoute[0]!.clone();
      start.x -= i * 60;
      start.z += (i - 1) * 14;
      g.position.copy(start);
      this.renderer.scene.add(g);
      this.shuttles.push({ group: g, pos: start.clone(), alive: true, hp: 60, speed: 13, pathT: i * 0.06 });
    }
    this.addStat((s) => { s.shuttlesTotal = count; s.shuttlesSurvived = 0; });
  }

  private startLeviathan(startPhase: LeviathanPhase): void {
    this.levActive = true;
    this.levPhase = startPhase;
    this.leviathan.cores.forEach((c) => {
      c.alive = true;
      c.hp = c.maxHp;
      c.mesh.visible = true;
      const cage = c.mesh.userData['cage'] as THREE.Mesh | undefined;
      if (cage) cage.visible = true;
    });
    this.leviathan.group.position.set(160, -14, -340);
    this.leviathan.group.rotation.y = Math.PI;
    this.leviathan.group.visible = true;
    this.levShootTimer = 3.5;
    this.levSpawnTimer = 7;
    this.levSweepTimer = 8;
    this.leviathan.update(0.016, this.levPhase, this.player.position);
    this.lighting.setCoreGlow(60000, new THREE.Vector3(160, 110, -340));
    this.addStat((s) => { s.optionalCoresDestroyed = 0; s.optionalCoresTotal = 2; });
    if (startPhase === 3) {
      this.ui.banner('LEVIATHAN — PHASE 3', 'THE CITY IS FALLING');
      this.finaleCollapseAt = [4, 5, 6, 7, 8].map((s) => s * 7);
    } else {
      this.ui.banner('LEVIATHAN RISING', 'DESTROY THE GLOWING CORES');
    }
    this.startCutscene([
      { text: 'COMMAND: “Seismic spike in the harbor. That’s no building.”', dur: 3.2 },
      { text: 'VANTA: “Talk about waking up on the wrong side of the bedrock.”', dur: 3.2 },
    ]);
  }

  private startSovereignDuel(): void {
    this.sovActive = true;
    this.sovereign.spawn(new THREE.Vector3(0, 90, -140), 1);
    this.renderer.scene.add(this.sovereign.group);
    this.ui.banner('THE SOVEREIGN', 'DUELIST CLASS — BREAK IT');
    this.startCutscene([
      { text: 'THE SOVEREIGN: “Little bird. You fly well… for prey.”', dur: 3 },
      { text: 'VANTA: “Then stop monologuing and fight.”', dur: 2.6 },
    ]);
    // Leviathan waits in the harbor for phase 2 of the finale
    this.leviathan.group.position.set(170, -14, -360);
    this.leviathan.group.rotation.y = Math.PI;
    this.leviathan.group.visible = true;
    this.levActive = false;
    this.leviathan.cores.forEach((c) => { c.alive = true; c.hp = c.maxHp; c.mesh.visible = true; });
    this.lighting.setCoreGlow(40000, new THREE.Vector3(170, 100, -360));
  }

  private startCutscene(lines: { text: string; dur: number }[]): void {
    this.cutsceneQueue = [...lines];
    this.cutsceneTimer = 0;
    this.ui.setLetterbox(true);
    // brief rail: dolly toward action if mission just started
    this.cameraDir.mode = 'cutscene';
    this.cameraDir.startCutsceneRail(
      this.cameraDir.camera.position.clone(),
      this.cameraDir.camera.position.clone().add(new THREE.Vector3(0, 4, -30)),
      this.player.position.clone().add(new THREE.Vector3(0, 0, -40)),
      3.2,
    );
  }

  // ================= combat helpers =================
  private currentModifier(): DailyModifier {
    return this.dailyModifier;
  }

  private setupMissionSpecials(def: MissionDefinition): void {
    if (def.id === 'm3') {
      this.ui.centerMsg('ESCORT THE SHUTTLES', 'Stay close — clear drone packs ahead');
    } else if (def.id === 'm4') {
      this.ui.centerMsg('DOME BREAKER', 'Break the gold domes first');
      if (this.zoneMarker) this.zoneMarker.visible = true;
    }
  }

  private isDaily(): boolean {
    return this.mode === 'daily';
  }

  private enemyDamageMul(): number {
    let m = this.difficulty === 'hard' ? 1.4 : 1;
    if (this.isDaily()) m *= (this.dailyModifier as { enemyDmg?: number }).enemyDmg ?? 1;
    return m;
  }

  private playerDamageMul(): number {
    let m = 1;
    if (this.isDaily()) m *= (this.dailyModifier as { dmgMul?: number }).dmgMul ?? 1;
    return m;
  }

  private scoreMul(): number {
    let m = this.difficulty === 'hard' ? 1.5 : 1;
    if (this.isDaily()) m *= (this.dailyModifier as { scoreMul?: number }).scoreMul ?? 1;
    return m;
  }

  private addStat(fn: (s: MissionStats) => void): void {
    if (this.runner) fn(this.runner.stats);
    else if (this.lastStatsSnapshot) fn(this.lastStatsSnapshot);
  }

  private distancePointToSegment(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
    const ab = new THREE.Vector3().subVectors(b, a);
    const t = THREE.MathUtils.clamp(new THREE.Vector3().subVectors(p, a).dot(ab) / Math.max(0.001, ab.lengthSq()), 0, 1);
    const closest = a.clone().addScaledVector(ab, t);
    return p.distanceTo(closest);
  }

  private handleKill(r: KillResult): void {
    const e = r.enemy;
    const pos = e.position.clone();
    const cfg = ENEMY_CONFIG[e.kind as keyof typeof ENEMY_CONFIG];
    this.vfx.explode(pos, cfg?.explosionScale ?? 1, r.bigKill || (cfg?.explosionScale ?? 1) > 1.4);
    this.audio.explosion((cfg?.explosionScale ?? 1) > 1.4);
    if (r.wasPriority) {
      this.audio.priorityKill();
      this.ui.killFeedEntry(`PRIORITY DOWN +${r.score.toLocaleString()}`, 'priority');
      this.ui.comboPopup('PRIORITY DOWN', 'priority');
    } else {
      this.ui.killFeedEntry(`${e.kind.toUpperCase()} DOWN +${r.score.toLocaleString()}`);
    }
    if (r.bigKill) {
      this.cameraDir.addTrauma(0.35);
      this.chromaPulse = Math.max(this.chromaPulse, 0.6);
    }
    this.addStat((s) => {
      s.kills++;
      if (r.wasPriority) s.priorityKills++;
      s.score += Math.round(r.score * (this.scoreMul() - 1) * 0 + (this.isDaily() ? r.score * ((this.dailyModifier as { scoreMul?: number }).scoreMul ?? 1) - r.score : 0));
      // score tracked centrally in combat; mirror total for objectives
      s.score = this.combat.score;
      s.highestComboTier = Math.max(s.highestComboTier, this.combat.combo.highestTier);
    });
    void pos;
    // wave-clear slow-mo hook (checked in loop via enemy count)
  }

  private damagePlayer(amount: number, fromPos: THREE.Vector3 | null): void {
    if (this.player.dead) return;
    const shieldBefore = this.player.shield;
    const dead = this.player.damage(amount);
    this.damageFlash = Math.min(1, this.damageFlash + 0.55);
    this.chromaPulse = Math.max(this.chromaPulse, 0.7);
    this.cameraDir.addTrauma(0.3);
    if (shieldBefore > 0 && this.player.shield <= 0) {
      this.addStat((s) => { s.shieldBreaks++; });
      this.audio.alarm();
      this.ui.centerMsg('SHIELD DOWN', 'Hull exposed — dodge and regroup');
    }
    if (amount >= 6) this.audio.playerHit();
    else this.audio.shieldHit();
    this.addStat((s) => {
      const hullNow = this.player.hull;
      s.hullDamageTaken = Math.max(s.hullDamageTaken, this.player.hullMax - hullNow);
    });
    void fromPos;
    if (dead) this.onPlayerDeath();
  }

  private onPlayerDeath(): void {
    this.deathsThisMission++;
    this.addStat((s) => { s.deaths++; });
    this.vfx.explode(this.player.position.clone(), 2.2, true);
    this.audio.explosion(true);
    this.audio.defeat();
    this.player.group.visible = false;
    this.ui.banner('VANTA DOWN', 'REDEPLOYING…');
    window.setTimeout(() => {
      if (this.mode === 'title') return;
      this.player.hull = this.player.hullMax * 0.7;
      this.player.shield = this.player.shieldMax;
      this.player.dead = false;
      this.player.group.visible = true;
      const rp = this.player.position;
      this.player.reset(new THREE.Vector3(rp.x, Math.max(90, this.city.clearHeightAt(rp.x, 90, rp.z)), rp.z), this.player.yaw);
      this.player.hull = this.player.hullMax * 0.7;
      this.ui.centerMsg('REDEPLOYED', 'Hull at 70% — mission continues');
    }, 2600);
  }

  private completeMission(_failed: boolean): void {
    // tally stats
    const stats = this.runner ? this.runner.stats : (this.lastStatsSnapshot ?? this.emptyStats());
    stats.score = this.combat.score;
    stats.kills = this.combat.kills;
    stats.priorityKills = this.combat.priorityKills;
    stats.shotsFired = this.combat.shotsFired;
    stats.shotsHit = this.combat.shotsHit;
    stats.highestComboTier = this.combat.combo.highestTier;
    stats.timeSec = this.missionTime;
    const def = this.missionDef ?? missionById('m1');
    const result = missionResult(def, stats);
    // persist progression
    const prevStars = this.save.data.stars[def.id] ?? 0;
    this.save.data.stars[def.id] = Math.max(prevStars, result.stars);
    const prevRank = this.save.data.bestRank[def.id] ?? 'C';
    const order = ['C', 'B', 'A', 'S', 'S+'];
    if (order.indexOf(result.rank) > order.indexOf(prevRank)) this.save.data.bestRank[def.id] = result.rank;
    this.save.data.bestScore[def.id] = Math.max(this.save.data.bestScore[def.id] ?? 0, result.score);
    this.save.data.totalScore += result.score;
    this.save.data.highestCombo = Math.max(this.save.data.highestCombo, this.combat.combo.highestTier);
    if (result.completed) {
      this.save.data.missionsCompleted = Math.max(
        this.save.data.missionsCompleted,
        Object.values(this.save.data.stars).filter((s) => s > 0).length,
      );
      if (def.id === 'm2') this.save.data.endlessUnlocked = true;
      const totalStars = Object.values(this.save.data.stars).reduce((a, b) => a + b, 0);
      if (totalStars >= 12) this.save.data.unlockedHard = true;
    }
    this.save.data.seenTutorial = true;
    this.save.persist();

    this.mode = 'results';
    this.input.exitPointerLock();
    this.clock.pin(null);
    this.combat.setFocus(false);
    this.audio.missionComplete();
    this.ui.banner(result.completed ? 'MISSION COMPLETE' : 'MISSION RESULTS', def.name.toUpperCase());

    const acc = this.combat.shotsFired > 0 ? Math.round(this.combat.accuracy * 100) : 0;
    const statsText =
      `<span>SCORE <b>${result.score.toLocaleString()}</b></span>` +
      `<span>KILLS <b>${stats.kills}</b></span>` +
      `<span>PRIORITY KILLS <b>${stats.priorityKills}</b></span>` +
      `<span>MAX COMBO <b>${['x1', 'x2', 'x4', 'x8'][stats.highestComboTier] ?? 'x1'}</b></span>` +
      `<span>ACCURACY <b>${acc}%</b></span>` +
      `<span>TIME <b>${Math.floor(stats.timeSec / 60)}:${String(Math.floor(stats.timeSec % 60)).padStart(2, '0')}</b></span>` +
      `<span>☆ ${def.starDescriptions[0]} <b>${result.starMet[0] ? '✓' : '—'}</b></span>` +
      `<span>☆ ${def.starDescriptions[1]} <b>${result.starMet[1] ? '✓' : '—'}</b></span>`;
    // screenshot moment: current canvas copy
    const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
    const shot = document.createElement('canvas');
    shot.width = 640; shot.height = 360;
    const sg = shot.getContext('2d');
    if (sg) { try { sg.drawImage(glCanvas, 0, 0, 640, 360); } catch { /* tainted/no frame yet */ } }
    this.ui.setLastScreenshot(shot);
    const card = buildShareCard({
      mission: def, result, maxComboTier: stats.highestComboTier, timeSec: stats.timeSec,
      screenshot: shot, gameUrl: window.location.href.split('#')[0]!,
    });
    window.setTimeout(() => this.ui.showResults(def, result, statsText, card), 1400);
    this.ui.show('hud');
  }

  private emptyStats(): MissionStats {
    return {
      score: 0, kills: 0, priorityKills: 0, highestComboTier: 0, shotsFired: 0, shotsHit: 0,
      hullDamageTaken: 0, shieldBreaks: 0, deaths: 0, timeSec: 0, domesBroken: 0,
      shuttlesSurvived: 0, shuttlesTotal: this.missionDef?.evacShuttles ?? 0, focusMultiKills: 0,
      ultimateCoreKill: false, optionalCoresDestroyed: 0, optionalCoresTotal: 0, mainCoresDestroyed: 0,
    };
  }

  private wasDailyRun = false;

  private finishEndlessRun(): void {
    const score = this.combat.score;
    const wasDaily = this.mode === 'daily';
    this.wasDailyRun = wasDaily;
    this.save.data.totalScore += score;
    this.save.data.highestCombo = Math.max(this.save.data.highestCombo, this.combat.combo.highestTier);
    if (wasDaily) this.save.data.dailyBest = Math.max(this.save.data.dailyBest, score);
    const name = window.prompt('LAST STAND complete! Enter callsign for leaderboard:', 'VANTA') ?? 'VANTA';
    this.save.addLeaderboard(name || 'VANTA', score);
    if (wasDaily) this.save.persist();
    this.completeMissionAsEndless(score);
  }

  private completeMissionAsEndless(score: number): void {
    const def = this.missionDef ?? missionById('m2');
    this.mode = 'results';
    this.input.exitPointerLock();
    this.clock.pin(null);
    const result = { completed: true, stars: 1, starMet: [true, false] as [boolean, boolean], rank: 'A' as const, score };
    const modeLabel = this.wasDailyRun
      ? `DAILY — ${this.dailyModifier.name.toUpperCase()}`
      : 'LAST STAND';
    const statsText =
      `<span>SCORE <b>${score.toLocaleString()}</b></span>` +
      `<span>WAVES <b>${this.endlessWave}</b></span>` +
      `<span>KILLS <b>${this.combat.kills}</b></span>` +
      `<span>MAX COMBO <b>${['x1', 'x2', 'x4', 'x8'][this.combat.combo.highestTier] ?? 'x1'}</b></span>` +
      `<span>MODE <b>${modeLabel}</b></span>` +
      `<span>LEADERBOARD <b>TOP 10 SAVED</b></span>`;
    const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
    const shot = document.createElement('canvas');
    shot.width = 640; shot.height = 360;
    const sg = shot.getContext('2d');
    if (sg) { try { sg.drawImage(glCanvas, 0, 0, 640, 360); } catch { /* noop */ } }
    const card = buildShareCard({
      mission: def, result, maxComboTier: this.combat.combo.highestTier, timeSec: this.missionTime,
      screenshot: shot, gameUrl: window.location.href.split('#')[0]!,
    });
    this.ui.showResults(def, result, statsText, card);
  }

  // ================= main loop =================
  run(): void {
    const tick = (now: number) => {
      this.raf = requestAnimationFrame(tick);
      const rawDt = Math.min(0.05, (now - this.lastNow) / 1000);
      this.lastNow = now;
      this.frame(rawDt);
      if (this.debugOn && this.debugEl) {
        this.debugEl.textContent =
          `FPS ${this.renderer.avgFps.toFixed(0)} (${this.renderer.frameMsAvg.toFixed(1)} ms)\n` +
          `calls ${this.renderer.drawCalls} · tris ${Math.round(this.renderer.triangles / 1000)}k\n` +
          `tier ${this.renderer.tier} · mode ${this.mode} · enemies ${this.enemies.live().length}\n` +
          `score ${this.combat.score} · combo x${this.combat.combo.multiplier} · focus ${Math.round(this.combat.focusEnergy * 100)}%\n` +
          `ult ${Math.round(this.combat.ultimateCharge * 100)}% · hull ${Math.round(this.player.hull)} · shield ${Math.round(this.player.shield)}`;
      }
    };
    this.raf = requestAnimationFrame(tick);
  }

  private frame(rawDt: number): void {
    const inGame = this.mode === 'mission' || this.mode === 'endless' || this.mode === 'daily';
    const dt = this.mode === 'paused' || this.mode === 'results' ? 0 : this.clock.update(rawDt);
    this.elapsed += dt;

    // audio intensity follows combo tier
    this.audio.intensity = this.combat.combo.tier;
    this.audio.updateMusic(rawDt);

    const input = this.input.poll({ fire: this.ui.touchState.fire, focus: this.ui.touchState.focus, boost: this.ui.touchState.boost });

    // global keys
    if (input.debugPressed) {
      this.debugOn = !this.debugOn;
      this.debugEl?.classList.toggle('hidden', !this.debugOn);
    }
    if (input.photoPressed && this.mode === 'photo') this.exitPhotoMode();
    else if (input.photoPressed && inGame) this.enterPhotoMode();
    if (input.pausePressed) {
      if (this.mode === 'paused') this.resumeGame();
      else if (inGame) this.pauseGame();
      else if (this.mode === 'photo') this.exitPhotoMode();
    }
    if (input.replayPressed && inGame && this.recorder.hasReplay) this.startReplay();
    if (this.mode === 'replay' && input.replayPressed) this.stopReplay();

    // cutscene subtitles
    if (this.cutsceneQueue.length > 0 && this.cameraDir.mode === 'cutscene') {
      this.cutsceneTimer += dt;
      const line = this.cutsceneQueue[0]!;
      if (this.cutsceneTimer >= line.dur) {
        this.cutsceneQueue.shift();
        this.cutsceneTimer = 0;
      }
      const cur = this.cutsceneQueue[0];
      this.ui.setSubtitle(cur ? cur.text : '');
      if (!cur) {
        this.ui.setLetterbox(false);
        this.ui.setSubtitle('');
        if (inGame) this.cameraDir.mode = 'chase';
      }
    }

    if (this.mode === 'title') {
      this.cameraDir.update(rawDt, this.player.position, this.player.forward, 0, {
        boosting: false, focus: false, baseFov: 60, reduceMotion: this.save.data.settings.reduceMotion,
      });
      this.city.update(rawDt, this.elapsed);
      this.lighting.follow(new THREE.Vector3(0, 40, 0));
      this.renderer.render(rawDt, rawDt * 1000, { focus: false, hitChroma: 0, bloomBoost: 0 });
      return;
    }

    if (this.mode === 'paused' || this.mode === 'results' || this.mode === 'photo') {
      if (this.mode === 'photo') this.updatePhoto(dt, input);
      else {
        this.cameraDir.update(rawDt, this.player.position, this.player.forward, this.player.roll, {
          boosting: false, focus: false, baseFov: 68, reduceMotion: true,
        });
      }
      this.city.update(dt, this.elapsed);
      this.renderer.render(rawDt, rawDt * 1000, { focus: false, hitChroma: this.chromaPulse * 0.4, bloomBoost: 0 });
      this.input.clearEdges();
      return;
    }

    if (this.mode === 'replay') {
      this.updateReplayPlayback(dt);
      this.city.update(dt * 0.4, this.elapsed);
      this.renderer.render(rawDt, rawDt * 1000, { focus: false, hitChroma: 0, bloomBoost: 0 });
      this.input.clearEdges();
      return;
    }

    if (!inGame) {
      this.renderer.render(rawDt, rawDt * 1000, { focus: false, hitChroma: 0, bloomBoost: 0 });
      this.input.clearEdges();
      return;
    }

    // ---- gameplay frame
    this.missionTime += dt;
    this.updatePlayer(dt, input);
    this.updateCombat(dt, input);
    this.updateEnemies(dt);
    this.updateBossSystems(dt);
    this.updateShuttles(dt);
    this.updateMissions(dt);
    this.updateWorld(dt, rawDt);
    this.updateHUDAndMarkers();

    // replay recording (~30Hz inside recorder)
    this.recordReplayFrame();

    this.input.clearEdges();
  }

  private updatePlayer(dt: number, input: ReturnType<InputSystem['poll']>): void {
    // dodge
    if (input.dodgePressed) {
      const dir = input.strafe !== 0 ? Math.sign(input.strafe) : (input.steerX < 0 ? -1 : 1);
      if (this.player.dodge(dir)) {
        this.audio.dodge();
        this.cameraDir.addTrauma(0.12);
        this.vfx.spawnTrail(
          this.player.position.clone().add(new THREE.Vector3(0, 0, 3)),
          this.player.forward.clone().multiplyScalar(-1),
          SKINS[this.save.data.skin % SKINS.length]!.glow, 1.2,
        );
      }
    }

    const mod = this.isDaily() ? this.dailyModifier : null;
    const thrustMul = mod ? ((mod as { thrustMul?: number }).thrustMul ?? 1) : 1;
    const boostMul = mod ? ((mod as { boostMul?: number }).boostMul ?? 1) : 1;
    this.player.update(dt, {
      steerX: input.steerX, steerY: input.steerY,
      thrust: input.thrust * thrustMul, strafe: input.strafe,
      rise: input.rise, fall: input.fall, boost: input.boost && boostMul >= 1,
    }, WORLD);

    // city collision
    const push = this.city.collide(this.player.position, 1.7);
    if (push) {
      this.player.position.add(push);
      this.player.velocity.multiplyScalar(0.35);
      this.cameraDir.addTrauma(0.25);
      this.chromaPulse = Math.max(this.chromaPulse, 0.5);
      if (push.length() > 1.2) this.damagePlayer(4, this.player.position);
    }

    // engine trails while boosting / moving fast
    if (this.player.boosting && Math.random() < 0.6) {
      this.vfx.spawnTrail(
        this.player.position.clone().add(new THREE.Vector3(0, 0.3, 1.2).applyQuaternion(this.player.group.quaternion)),
        this.player.forward.clone().multiplyScalar(-1),
        SKINS[this.save.data.skin % SKINS.length]!.glow, 0.9,
      );
      this.audio.boostLoop(true);
    }

    // low health heartbeat
    const hullFrac = this.player.hull / this.player.hullMax;
    if (hullFrac < 0.3 && !this.player.dead) {
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        this.heartbeatTimer = 0.9;
        this.audio.heartbeat();
      }
    }
  }

  private updateCombat(dt: number, input: ReturnType<InputSystem['poll']>): void {
    const live = this.enemies.live();
    // Fresh spatial hash before any raycasts this frame (no stale positions).
    this.spatial.clear();
    for (const e of live) this.spatial.insert(e.id, e.position);
    this.combat.refreshThreats(live, this.player.position, this.missionDef?.id === 'm4' ? this.civilianZone : null);
    this.combat.update(dt, input.focus);

    // Focus lock toggling on fire press while in focus
    const firePressed = input.fire && !this.fireHeldPrev;
    const focusReleased = !input.focus && this.focusHeldPrev;
    if (this.combat.focusActive && firePressed) {
      // lock nearest enemy to crosshair ray
      const target = this.pickTargetAtCrosshair(live, 420, 9);
      if (target) {
        const locked = this.combat.toggleFocusLock(target);
        this.audio.focusLock();
        if (locked) this.ui.comboPopup('LOCKED', '');
      }
    }
    if (focusReleased && this.combat.focusLocks.length > 0) {
      const locks = this.combat.releaseFocusLocks();
      this.fireFocusMissiles(locks);
      this.audio.focusRelease(locks.length);
      if (locks.length >= 2) this.ui.comboPopup(`FOCUS x${locks.length} — FIRE!`, 'tier');
    }
    if (this.combat.focusActive && this.combat.focusEnergy <= 0.01) {
      const locks = this.combat.releaseFocusLocks();
      if (locks.length) { this.fireFocusMissiles(locks); this.audio.focusRelease(locks.length); }
    }

    // Ultimate
    if (input.ultimatePressed) {
      if (this.combat.ultimateCharge >= 1) {
        this.combat.consumeUltimate();
        const from = this.player.position.clone().addScaledVector(this.player.forward, 2);
        this.projectiles.startBeam(from, this.player.forward.clone(), 260, 3);
        this.bloomBoost = 1;
        this.cameraDir.addTrauma(0.65);
        this.audio.ultimateFire();
        this.ui.banner('SKYBREAKER', 'ULTIMATE ONLINE');
        this.clock.slowmo(0.8, 0.3);
        this.ultimateBeamActive = true;
      } else {
        this.ui.centerMsg('SKYBREAKER CHARGING', `${Math.round(this.combat.ultimateCharge * 100)}% — kill Priority Threats`);
        this.audio.uiBack();
      }
    }
    if (this.ultimateBeamActive) {
      this.applyUltimateBeamDamage(live);
      this.bloomBoost = Math.max(0, this.bloomBoost - dt * 0.5);
      if (!this.projectiles.beamActive) {
        this.ultimateBeamActive = false;
        this.bloomBoost = 0;
      }
    }

    // Primary fire (twin blasters, alternating). Fire edges for Focus locks
    // track the physical button every frame, independent of the focus block.
    this.player.fireCooldown -= dt;
    if (input.fire && !this.combat.focusActive && !this.player.dead && this.player.fireCooldown <= 0) {
      this.player.fireCooldown = 0.11;
      this.fireBlasters(live);
    }
    this.fireHeldPrev = input.fire;
    this.focusHeldPrev = input.focus;

    // tutorial flow (Mission 1)
    this.updateTutorial(live);
  }

  private ultimateBeamActive = false;

  private pickTargetAtCrosshair(live: Enemy[], maxDist: number, coneDeg: number): Enemy | null {
    let best: Enemy | null = null;
    let bestScore = -Infinity;
    const cosCone = Math.cos(THREE.MathUtils.degToRad(coneDeg));
    for (const e of live) {
      if (!e.alive) continue;
      const to = new THREE.Vector3().subVectors(e.position, this.player.position);
      const d = to.length();
      if (d > maxDist) continue;
      const dot = to.normalize().dot(this.player.forward);
      if (dot < cosCone && !this.combat.isPriority(e)) continue;
      const score = dot * 1000 - d * 0.05 + (this.combat.isPriority(e) ? 60 : 0);
      if (score > bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  private fireBlasters(live: Enemy[]): void {
    this.combat.shotsFired += 2;
    const tracerColor = TRACER_COLORS[this.save.data.tracerColor % TRACER_COLORS.length]!;
    const spread = this.isTouchDevice() ? 0.012 : 0.004;
    let anyHit = false;
    for (const side of [-1, 1]) {
      const muzzle = this.player.position.clone()
        .add(new THREE.Vector3(side * 1.1, -0.1, -1).applyQuaternion(this.player.group.quaternion));
      const dir = this.player.forward.clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, 0))
        .normalize();
      // aim assist: snap toward nearest priority in wide cone on touch
      let aimDir = dir;
      let aimTarget: Enemy | null = null;
      if (this.isTouchDevice()) {
        aimTarget = this.pickTargetAtCrosshair(live, 380, 14);
        if (aimTarget) aimDir = new THREE.Vector3().subVectors(aimTarget.position, muzzle).normalize();
      }
      const hit = this.spatial.raycast(muzzle, aimDir, 420, (id) => {
        const e = this.enemyById(id, live);
        return e ? e.radius + 0.6 : 2;
      });
      const tracerEnd = hit
        ? muzzle.clone().addScaledVector(aimDir, hit.dist)
        : muzzle.clone().addScaledVector(aimDir, 320);
      this.vfx.spawnTracer(muzzle, tracerEnd, tracerColor);
      this.vfx.muzzleFlash(muzzle, tracerColor);
      if (hit) {
        const target = this.enemyById(hit.id, live) ?? aimTarget;
        if (target && target.alive) {
          anyHit = true;
          this.combat.shotsHit++;
          const bearer = this.enemies.shieldBearerFor(target.position);
          const dmg = 4 * this.playerDamageMul();
          const result = this.combat.damageEnemy(target, dmg, bearer);
          if (!result) {
            // sparks already via onHitEnemy; knockback feel
            target.velocity.addScaledVector(aimDir, 2.5);
          } else {
            this.applyKillSideEffects(result);
          }
        }
      }
    }
    this.audio.shoot();
    this.cameraDir.addTrauma(anyHit ? 0.03 : 0.015);
    void live;
  }

  private enemyById(id: number, live: Enemy[]): Enemy | null {
    return live.find((e) => e.id === id) ?? null;
  }

  private fireFocusMissiles(locks: Enemy[]): void {
    if (!locks.length) return;
    const from = this.player.position.clone();
    locks.forEach((e, i) => {
      window.setTimeout(() => {
        if (!e.alive) return;
        const origin = from.clone().add(new THREE.Vector3((i % 2 === 0 ? -2 : 2), 1, 1));
        this.projectiles.fireMissile(origin, this.player.forward.clone(), e.group, e.position.clone());
        // tag missile target id via userData on mesh
        const m = this.projectiles.missiles.find((mm) => mm.alive && mm.target === e.group);
        if (m) m.mesh.userData['enemyId'] = e.id;
        this.vfx.burstSparks(origin, 6, new THREE.Color(0xffaa33), 10, 0.3);
      }, i * 110);
    });
    this.addStat((s) => { if (locks.length >= 2) s.focusMultiKills++; });
  }

  private applyUltimateBeamDamage(live: Enemy[]): void {
    const dmgPerSec = 260 * this.playerDamageMul();
    // damage every enemy within beam cone (generous)
    const from = this.player.position;
    for (const e of [...live]) {
      if (!e.alive) continue;
      const to = new THREE.Vector3().subVectors(e.position, from);
      const d = to.length();
      if (d > 270) continue;
      const dot = to.normalize().dot(this.player.forward);
      if (dot < 0.965) continue;
      const bearer = this.enemies.shieldBearerFor(e.position);
      const result = this.combat.damageEnemy(e, dmgPerSec * 0.016, bearer, false);
      if (result) this.applyKillSideEffects(result);
      this.vfx.burstSparks(e.position.clone(), 2, new THREE.Color(0x9be8ff), 12, 0.25);
    }
    // beam vs Leviathan cores
    if (this.levActive) {
      for (const core of this.leviathan.cores) {
        if (!core.alive) continue;
        const to = new THREE.Vector3().subVectors(core.worldPos, from);
        const d = to.length();
        if (d > 400) continue;
        const dot = to.normalize().dot(this.player.forward);
        if (dot < 0.97) continue;
        this.damageLeviathanCore(core, dmgPerSec * 0.016 * 1.6, true);
      }
    }
    if (this.sovActive && this.sovereign.alive) {
      const to = new THREE.Vector3().subVectors(this.sovereign.position, from);
      const d = to.length();
      const dot = to.normalize().dot(this.player.forward);
      if (d < 280 && dot > 0.96) this.damageSovereign(340 * 0.016 * this.playerDamageMul());
    }
  }

  private applyKillSideEffects(result: KillResult): void {
    // handled in handleKill via events; wave-clear slow-mo check here
    const live = this.enemies.live().filter((e) => e.alive);
    if (live.length === 0 && result.bigKill) {
      this.clock.slowmo(0.4, 0.25);
      this.ui.killFeedEntry('WAVE CLEARED', 'gold');
    }
  }

  private updateEnemies(dt: number): void {
    const live = this.enemies.live();
    for (const e of live) {
      if (!e.alive) continue;
      e.update(dt, this.elapsed, this.player.position, this.civilianZone, this.combat.isPriority(e), live);
      // bomber reaching zone -> civilian damage event
      if (e.kind === 'bomber' && e.zoneDistance < 26) {
        this.vfx.explode(e.position.clone(), 1.6, true);
        this.audio.explosion(true);
        this.ui.centerMsg('CIVILIAN ZONE HIT', 'Bomber reached the evac point');
        this.addStat((s) => { s.hullDamageTaken += 10; });
        e.kill();
        this.cameraDir.addTrauma(0.5);
      }
    }
    // projectiles update (bolts vs player, missiles vs enemies)
    this.projectiles.update(
      dt,
      this.player.position,
      2.1,
      (pos, damage) => {
        this.vfx.burstSparks(pos, 8, new THREE.Color(0xff7755), 14, 0.35);
        this.damagePlayer(damage, pos);
      },
      (pos) => {
        // missile impact: find nearest enemy / core
        this.missileImpact(pos);
      },
      (pos, dir) => {
        if (Math.random() < 0.5) this.vfx.spawnTrail(pos, dir, 0xffaa33, 0.5);
      },
      (id) => {
        const e = this.enemies.live().find((x) => x.id === id);
        return e ? e.position : null;
      },
      (m) => (m.mesh.userData['enemyId'] as number) ?? -1,
    );
    this.vfx.update(dt);
  }

  private missileImpact(pos: THREE.Vector3): void {
    // nearest enemy within 6m
    let best: Enemy | null = null;
    let bestD = 36;
    for (const e of this.enemies.live()) {
      if (!e.alive) continue;
      const d = e.position.distanceToSquared(pos);
      if (d < bestD) { bestD = d; best = e; }
    }
    // cores?
    if (this.levActive) {
      for (const core of this.leviathan.cores) {
        if (core.alive && core.worldPos.distanceToSquared(pos) < 100) {
          this.damageLeviathanCore(core, 90 * this.playerDamageMul(), false);
          this.vfx.explode(pos, 1.3, false);
          return;
        }
      }
    }
    if (this.sovActive && this.sovereign.alive && this.sovereign.position.distanceToSquared(pos) < 60) {
      this.damageSovereign(120 * this.playerDamageMul());
      this.vfx.explode(pos, 1.2, false);
      return;
    }
    if (best) {
      const bearer = this.enemies.shieldBearerFor(best.position);
      const result = this.combat.damageEnemy(best, 30 * this.playerDamageMul(), bearer, true);
      if (result) this.applyKillSideEffects(result);
      this.vfx.explode(best.position.clone(), 0.9, false);
    } else {
      this.vfx.explode(pos, 0.8, false);
    }
  }

  private damageLeviathanCore(core: import('../entities/boss/leviathan').LeviathanCore, amount: number, byUltimate: boolean): void {
    if (!core.alive) return;
    this.combat.shotsHit++;
    const destroyed = this.leviathan.damageCore(core, amount);
    this.vfx.burstSparks(core.worldPos.clone(), 6, new THREE.Color(0xffaa33), 16, 0.4);
    this.audio.hit();
    if (destroyed) {
      this.vfx.explode(core.worldPos.clone(), 2.4, true);
      this.audio.explosion(true);
      this.clock.slowmo(0.45, 0.25);
      this.clock.hitStop(0.05);
      this.cameraDir.addTrauma(0.55);
      this.combat.score += core.optional ? 1500 : 4000;
      this.combat.addUltimate(0.15);
      this.focusSafeAdd(0.3);
      this.ui.killFeedEntry(core.optional ? 'OPTIONAL CORE DESTROYED' : 'CORE DESTROYED', 'gold');
      this.ui.comboPopup(core.optional ? 'OPTIONAL CORE!' : 'CORE DOWN!', 'tier');
      if (byUltimate && !core.optional) {
        this.addStat((s) => { s.ultimateCoreKill = true; });
        this.ui.centerMsg('SKYBREAKER TO THE CORE', 'Ultimate kill confirmed');
      }
      this.addStat((s) => {
        s.kills++;
        s.score = this.combat.score;
        if (core.optional) s.optionalCoresDestroyed++;
        else s.mainCoresDestroyed++;
      });
      this.audio.priorityKill();
      this.onLeviathanCoreDestroyed(core);
    }
  }

  private focusSafeAdd(v: number): void {
    this.combat.focusEnergy = Math.min(1, this.combat.focusEnergy + v);
  }

  private onLeviathanCoreDestroyed(core: import('../entities/boss/leviathan').LeviathanCore): void {
    void core;
    const bosses = this.leviathan;
    const mainAlive = bosses.mainCoresAlive();
    if (this.levPhase === 1 && mainAlive <= 2) {
      this.levPhase = 2;
      this.ui.banner('LEVIATHAN — PHASE 2', 'SWEEP BEAMS ONLINE');
      this.audio.alarm();
      this.startCutscene([
        { text: 'COMMAND: “Its hull is venting plasma — cores exposed. Keep pressure on!”', dur: 3 },
      ]);
      this.levSweepTimer = 4;
    } else if (this.levPhase === 2 && mainAlive <= 1 && this.missionDef?.id === 'm5') {
      // M5 ends after phase 2 clear (2 main cores down)
      this.levActive = false;
      if (this.runner) this.runner.finish();
      this.completeMission(false);
      return;
    } else if (this.levPhase === 2 && mainAlive <= 1) {
      this.levPhase = 3;
      this.ui.banner('LEVIATHAN — PHASE 3', 'FINAL CORE EXPOSED');
      this.audio.alarm();
      this.finaleCollapseAt = this.elapsed ? [this.elapsed + 5, this.elapsed + 11, this.elapsed + 17] : [5, 11, 17];
      this.startCutscene([
        { text: 'VANTA: “One core left. The whole skyline is coming down with it — finish this.”', dur: 3 },
      ]);
    }
    if (bosses.allCoresDead()) {
      this.levActive = false;
      this.vfx.explode(bosses.position.clone().add(new THREE.Vector3(0, 90, 0)), 6, true);
      this.audio.explosion(true);
      this.ui.banner('LEVIATHAN DOWN', 'NEON CITY STANDS');
      this.clock.slowmo(1.2, 0.2);
      if (this.runner) this.runner.finish();
      window.setTimeout(() => { if (this.mode === 'mission') this.completeMission(false); }, 1600);
    }
  }

  private damageSovereign(amount: number): void {
    if (!this.sovereign.alive) return;
    this.combat.shotsHit++;
    const died = this.sovereign.damage(amount);
    this.vfx.burstSparks(this.sovereign.position.clone(), 5, new THREE.Color(0xffcc55), 14, 0.35);
    this.audio.hit();
    if (died) {
      this.sovActive = false;
      this.vfx.explode(this.sovereign.position.clone(), 2.6, true);
      this.audio.explosion(true);
      this.combat.score += 8000;
      this.ui.banner('SOVEREIGN BROKEN', 'NOW THE TITAN');
      this.clock.slowmo(0.6, 0.25);
      this.addStat((s) => { s.kills++; s.score = this.combat.score; });
      // finale phase: activate full Leviathan phase 3
      if (this.missionDef?.id === 'm6') {
        window.setTimeout(() => {
          if (this.mode !== 'mission') return;
          this.levActive = true;
          this.levPhase = 3;
          this.lighting.setCoreGlow(70000, new THREE.Vector3(170, 110, -360));
          this.ui.banner('LEVIATHAN — PHASE 3', 'FINISH IT');
          this.finaleCollapseAt = [this.missionTime + 6, this.missionTime + 13, this.missionTime + 20];
        }, 2200);
      } else {
        window.setTimeout(() => { if (this.mode === 'mission') this.completeMission(false); }, 1800);
      }
    }
  }

  private updateBossSystems(dt: number): void {
    if (this.sovActive && this.sovereign.alive) {
      const out = this.sovereign.update(dt, this.elapsed, this.player.position, this.difficulty === 'hard' ? 1.3 : 1);
      const muzzle = this.sovereign.position.clone();
      for (const dir of out.shots) {
        this.projectiles.fireBolt(muzzle, dir, 130, 10 * this.enemyDamageMul(), 0xffcc33);
        this.audio.enemyShoot();
      }
      if (out.blinkTo) {
        this.vfx.burstSparks(this.sovereign.position.clone(), 16, new THREE.Color(0xffcc55), 18, 0.4);
        this.sovereign.position.copy(out.blinkTo);
        this.vfx.burstSparks(out.blinkTo, 16, new THREE.Color(0xffcc55), 18, 0.4);
        this.audio.focusLock();
      }
      if (out.lungeBeam) {
        const from = this.sovereign.position.clone();
        const target = this.player.position.clone();
        // damage if player roughly in path
        if (this.distancePointToSegment(this.player.position, from, target) < 4) {
          this.damagePlayer(14 * this.enemyDamageMul(), from);
        }
        this.projectiles.startBeam(from, new THREE.Vector3().subVectors(target, from).normalize(), from.distanceTo(target), 0.35);
        window.setTimeout(() => this.projectiles.stopBeam(), 380);
      }
      // keep sovereign in bounds
      this.sovereign.position.y = THREE.MathUtils.clamp(this.sovereign.position.y, 14, 220);
    }
    if (this.sovActive && !this.sovereign.alive) this.sovActive = false;

    if (this.levActive || this.leviathan.group.visible) {
      this.leviathan.update(dt, this.levPhase, this.player.position);
      // shell visual
    }
    if (!this.levActive) return;

    // artillery volleys (phase 1+)
    this.levShootTimer -= dt;
    if (this.levShootTimer <= 0 && this.levPhase >= 1) {
      this.levShootTimer = this.levPhase === 3 ? 1.6 : this.levPhase === 2 ? 2.4 : 3.2;
      const from = this.leviathan.cannonMuzzle();
      const target = this.player.position.clone().add(new THREE.Vector3(
        (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 14,
      ));
      const dir = new THREE.Vector3().subVectors(target, from).normalize();
      for (let i = 0; i < (this.levPhase === 3 ? 4 : 3); i++) {
        const spread = dir.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.04, (Math.random() - 0.5) * 0.06)).normalize();
        this.projectiles.fireBolt(from.clone(), spread, 110, 12 * this.enemyDamageMul(), 0xff5533);
      }
      this.audio.enemyShoot();
      this.vfx.burstSparks(from, 8, new THREE.Color(0xff8844), 12, 0.3);
    }

    // drone factory spawns
    this.levSpawnTimer -= dt;
    if (this.levSpawnTimer <= 0) {
      this.levSpawnTimer = this.levPhase === 3 ? 5 : this.levPhase === 2 ? 8 : 12;
      if (this.enemies.live().length < 10) {
        const kinds: import('../systems/threatlock').EnemyKind[] = ['swarmer', 'swarmer', 'gunship', this.levPhase >= 2 ? 'lancer' : 'swarmer'];
        const kind = kinds[Math.floor(Math.random() * kinds.length)]!;
        const at = this.leviathan.group.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 60, 130, 20));
        this.enemies.spawn(kind, at, this.player.position.clone(), this.difficulty === 'hard' ? 1.5 : 1, this.enemyEvents);
      }
    }

    // sweep beams (phase 2+): rotating beams from left arm + mouth
    if (this.levPhase >= 2) {
      this.levSweepTimer -= dt;
      if (this.levSweepTimer <= 0) {
        this.levSweepTimer = this.levPhase === 3 ? 4.5 : 7;
        const from = this.leviathan.sweepEmitter();
        const target = this.player.position.clone();
        const dir = new THREE.Vector3().subVectors(target, from).normalize();
        this.projectiles.startBeam(from, dir, from.distanceTo(target) + 30, 1.1);
        this.audio.ultimateFire();
        this.ui.centerMsg('SWEEP BEAM', 'Break the line — dodge sideways');
        // damage check while beam sweeps: approximate with distance to segment at fire moment + continuous in update
        this.levSweeping = { from: from.clone(), dir: dir.clone(), t: 0 };
        this.cameraDir.addTrauma(0.3);
      }
    }
    if (this.levSweeping) {
      const sw = this.levSweeping;
      sw.t += dt;
      // sweep dir rotates slowly
      sw.dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.35);
      const end = sw.from.clone().addScaledVector(sw.dir, 500);
      this.projectiles.beamGroup.position.copy(sw.from);
      this.projectiles.beamGroup.lookAt(end);
      if (this.distancePointToSegment(this.player.position, sw.from, end) < 3.4) {
        this.damagePlayer(26 * dt * 3 * this.enemyDamageMul(), sw.from);
      }
      if (sw.t > 1.1) {
        this.projectiles.stopBeam();
        this.levSweeping = null;
      }
    }

    // finale collapses
    for (let i = 0; i < this.finaleCollapseAt.length; i++) {
      if (this.missionTime >= this.finaleCollapseAt[i]! && this.finaleStage <= i) {
        this.finaleStage = i + 1;
        this.city.triggerCollapse(i % 3);
        this.cameraDir.addTrauma(0.7);
        this.audio.explosion(true);
        this.ui.centerMsg('STRUCTURE COLLAPSE', 'The skyline is coming down');
        this.vfx.explode(this.player.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 120, -20, -80)), 3, true);
      }
    }
  }

  private levSweeping: { from: THREE.Vector3; dir: THREE.Vector3; t: number } | null = null;

  private updateShuttles(dt: number): void {
    if (!this.shuttles.length) return;
    let survived = 0;
    for (const s of this.shuttles) {
      if (!s.alive) continue;
      s.pathT += dt * 0.028 * s.speed / 13;
      const t = Math.min(1, s.pathT);
      // interpolate route
      const segs = this.evacRoute.length - 1;
      const ft = t * segs;
      const idx = Math.min(segs - 1, Math.floor(ft));
      const f = ft - idx;
      const a = this.evacRoute[idx]!;
      const b = this.evacRoute[idx + 1]!;
      s.pos.lerpVectors(a, b, f);
      s.pos.x -= (s.pathT > 0.98 ? 0 : 0); // keep in route
      s.group.position.copy(s.pos);
      // face travel
      const ahead = b.clone().sub(a).normalize();
      s.group.lookAt(s.pos.clone().add(ahead));
      // bob
      s.group.position.y += Math.sin(this.elapsed * 2 + s.pathT * 20) * 0.4;
      // enemy fire can kill shuttles (rare stray bolts)
      for (const bolt of this.projectiles.bolts) {
        if (bolt.alive && bolt.pos.distanceToSquared(s.pos) < 30) {
          s.hp -= bolt.damage;
          bolt.alive = false;
          bolt.mesh.visible = false;
          this.vfx.burstSparks(s.pos.clone(), 8, new THREE.Color(0xffaa55), 12, 0.4);
          if (s.hp <= 0) {
            s.alive = false;
            s.group.visible = false;
            this.vfx.explode(s.pos.clone(), 1.8, true);
            this.audio.explosion(true);
            this.ui.killFeedEntry('EVAC SHUTTLE LOST', 'priority');
          }
          break;
        }
      }
      if (s.alive && t >= 0.99) {
        s.alive = false;
        s.group.visible = false;
        survived++;
        this.ui.killFeedEntry('SHUTTLE SAFE', 'gold');
      }
    }
    const arrived = this.shuttles.filter((s) => !s.group.visible && s.hp > 0).length;
    this.addStat((st) => { st.shuttlesSurvived = arrived; });
    void survived;
  }

  private updateMissions(dt: number): void {
    if (this.mode === 'mission' && this.runner) {
      this.runner.update(dt, {
        playerPos: this.player.position,
        spawn: (kind, at, waypoint) => {
          const diff = this.difficulty === 'hard' ? 1.5 : 1;
          const e = this.enemies.spawn(kind, at, waypoint, diff, this.enemyEvents);
          return !!e;
        },
        liveCount: () => this.enemies.live().filter((e) => e.alive).length,
        civilianZone: this.civilianZone,
        clearHeight: (x, y, z) => this.city.clearHeightAt(x, y, z),
      });
      // mirror combat stats into runner
      const st = this.runner.stats;
      st.score = this.combat.score;
      st.kills = this.combat.kills;
      st.priorityKills = this.combat.priorityKills;
      st.shotsFired = this.combat.shotsFired;
      st.shotsHit = this.combat.shotsHit;
      st.highestComboTier = Math.max(st.highestComboTier, this.combat.combo.highestTier);
      st.timeSec = this.missionTime;
      st.hullDamageTaken = Math.max(st.hullDamageTaken, this.player.hullMax - this.player.hull);
      st.deaths = this.deathsThisMission;
      // Swarm Day modifier: extra swarmers
      if (this.isDaily() && (this.dailyModifier as { swarmMul?: number }).swarmMul) {
        if (Math.random() < dt * 0.5) {
          const ang = Math.random() * Math.PI * 2;
          const at = this.player.position.clone().add(new THREE.Vector3(Math.cos(ang) * 260, 30, Math.sin(ang) * 260));
          this.enemies.spawn('swarmer', at, this.player.position.clone(), 1, this.enemyEvents);
        }
      }
    } else if (this.mode === 'endless' || this.mode === 'daily') {
      this.updateEndless(dt);
    }
  }

  private updateEndless(dt: number): void {
    this.endlessTimer -= dt;
    const live = this.enemies.live().filter((e) => e.alive).length;
    if (this.endlessTimer <= 0 && live < 14) {
      this.endlessWave++;
      this.endlessDifficulty = 1 + this.endlessWave * 0.12;
      this.endlessTimer = 9;
      const budget = 4 + this.endlessWave * 2;
      const kinds: import('../systems/threatlock').EnemyKind[] =
        this.endlessWave >= 2 ? ['swarmer', 'gunship', 'swarmer', 'lancer', 'shieldbearer', 'bomber'] : ['swarmer', 'swarmer', 'gunship'];
      for (let i = 0; i < budget; i++) {
        const kind = kinds[Math.floor(Math.random() * kinds.length)]!;
        const ang = Math.random() * Math.PI * 2;
        const rad = 240 + Math.random() * 140;
        const at = this.player.position.clone().add(new THREE.Vector3(Math.cos(ang) * rad, 24 + Math.random() * 50, Math.sin(ang) * rad));
        this.enemies.spawn(kind, at, this.isDaily() ? this.civilianZone : this.player.position.clone(), this.endlessDifficulty, this.enemyEvents);
      }
      this.ui.banner(`WAVE ${this.endlessWave}`, this.isDaily() ? this.dailyModifier.name.toUpperCase() : 'LAST STAND');
      this.audio.alarm();
      this.endlessScoreAtWaveStart = this.combat.score;
    }
    void this.endlessScoreAtWaveStart;
    // endless ends on death (hull zero with no redeploy mercy after wave 3)
    if (this.player.dead && this.endlessWave >= 2) {
      window.setTimeout(() => { if (this.mode === 'endless' || this.mode === 'daily') this.finishEndlessRun(); }, 1800);
    }
    // daily soft cap: endless continues until death; fairness timer
  }

  private updateWorld(dt: number, rawDt: number): void {
    this.city.update(dt, this.elapsed);
    this.lighting.follow(this.player.position);
    if (this.zoneMarker) {
      this.zoneMarker.rotation.z += dt * 0.6;
      const s = 1 + Math.sin(this.elapsed * 2.4) * 0.07;
      this.zoneMarker.scale.setScalar(s);
    }
    this.damageFlash = Math.max(0, this.damageFlash - rawDt * 1.8);
    this.chromaPulse = Math.max(0, this.chromaPulse - rawDt * 2.2);
    if (this.player.boosting) this.chromaPulse = Math.max(this.chromaPulse, 0.35);

    const focusTarget = this.combat.focusActive ? 60 : 40;
    this.renderer.camera.fov = this.cameraDir.fovCurrent;
    void focusTarget;
    this.cameraDir.update(dt, this.player.position, this.player.forward, this.player.roll, {
      boosting: this.player.boosting, focus: this.combat.focusActive,
      baseFov: 68, reduceMotion: this.save.data.settings.reduceMotion,
    });
    this.renderer.render(rawDt, rawDt * 1000, {
      focus: this.combat.focusActive,
      hitChroma: this.chromaPulse,
      bloomBoost: this.bloomBoost,
    }, this.combat.focusActive ? 55 : 40);
  }

  private updateTutorial(live: Enemy[]): void {
    if (this.tutorialStage >= 99) return;
    const id = this.missionDef?.id;
    if (id === 'm1') {
      if (this.tutorialStage === 0) {
        this.ui.tutorial('Mouse = steer · WASD = thrust · Hold SHIFT to boost');
        if (this.player.boosting) this.tutorialStage = 1;
      } else if (this.tutorialStage === 1) {
        this.ui.tutorial('Left-click to fire twin blasters — lead your targets');
        if (this.combat.kills >= 2) this.tutorialStage = 2;
      } else if (this.tutorialStage === 2) {
        this.ui.tutorial('Press E to barrel-roll through fire (brief invulnerability)');
        if (this.combat.kills >= 6) this.tutorialStage = 3;
      } else if (this.tutorialStage === 3) {
        this.ui.tutorial('Red/gold brackets = Priority Threats. Kill them first!');
        if (live.length > 0 && this.combat.priorityKills >= 1) this.tutorialStage = 4;
        if (this.combat.kills >= 12) this.tutorialStage = 99;
      } else {
        this.ui.tutorial('Hold RIGHT-MOUSE for Focus — click targets, release to launch missiles');
        if (this.combat.kills >= 20) { this.tutorialStage = 99; this.ui.tutorial(''); }
      }
    } else if (id === 'm2' && this.tutorialStage < 99) {
      this.ui.tutorial('Priority kills raise your combo tier — watch the brackets!');
      if (this.combat.priorityKills >= 2) this.tutorialStage = 99;
    }
  }

  private updateHUDAndMarkers(): void {
    const live = this.enemies.live();
    let objectiveText = this.missionDef?.objectiveText ?? '';
    let objectiveProgress = 0;
    if (this.runner) {
      const ev = evaluateMission(this.runner.def, this.runner.stats);
      objectiveProgress = ev.mainProgress;
      objectiveText = this.runner.def.objectiveText;
    } else if (this.mode === 'endless') {
      objectiveText = `LAST STAND — WAVE ${this.endlessWave}`;
      objectiveProgress = Math.min(1, this.combat.kills / 50);
    } else if (this.mode === 'daily') {
      objectiveText = `DAILY · ${this.dailyModifier.name.toUpperCase()} — WAVE ${this.endlessWave}`;
      objectiveProgress = Math.min(1, this.combat.kills / 60);
    }
    // boss objectives override text
    if (this.leviathan.group.visible && (this.levActive || this.missionDef?.bossMission)) {
      const alive = this.leviathan.mainCoresAlive();
      objectiveText = `LEVIATHAN phase ${this.levPhase} — ${alive} core${alive === 1 ? '' : 's'} left`;
      objectiveProgress = 1 - alive / 3;
    }
    if (this.sovActive && this.sovereign.alive) {
      objectiveText = `THE SOVEREIGN — hull ${Math.max(0, Math.round(this.sovereign.hp / this.sovereign.maxHp * 100))}%`;
      objectiveProgress = 1 - Math.max(0, this.sovereign.hp) / this.sovereign.maxHp;
    }

    const hud: HUDState = {
      shieldFrac: this.player.shield / this.player.shieldMax,
      hullFrac: this.player.hull / this.player.hullMax,
      focusFrac: this.combat.focusEnergy,
      ultimateFrac: this.combat.ultimateCharge,
      comboTier: this.combat.combo.tier,
      comboTimerFrac: this.combat.combo.timer > 0 ? this.combat.combo.timer / this.combat.combo.maxTimer : 0,
      score: this.combat.score,
      objectiveText,
      objectiveProgress,
      timeSec: this.missionTime,
      energyFrac: this.player.energy,
      focusActive: this.combat.focusActive,
      focusLocks: this.combat.focusLocks.length,
      damageFlash: this.damageFlash,
      time: this.elapsed,
      enemyCount: live.filter((e) => e.alive).length,
    };

    // off-screen arrows + priority brackets (project world -> screen)
    const w = window.innerWidth;
    const h = window.innerHeight;
    const camYaw = Math.atan2(-this.player.forward.x, -this.player.forward.z);
    let arrowsHtml = '';
    let bracketsHtml = '';
    const threatColorblind = this.save.data.settings.colorblindThreats;
    void threatColorblind;
    for (const e of live) {
      if (!e.alive) continue;
      const isPri = this.combat.isPriority(e);
      const isLocked = this.combat.focusLocks.includes(e);
      const proj = e.position.clone().project(this.renderer.camera);
      const behind = proj.z > 1;
      const sx = (proj.x * 0.5 + 0.5) * w;
      const sy = (-proj.y * 0.5 + 0.5) * h;
      const onScreen = !behind && sx > 40 && sx < w - 40 && sy > 40 && sy < h - 40;
      if (onScreen) {
        if (isPri) bracketsHtml += `<div class="priority-bracket" style="left:${sx}px;top:${sy}px"></div>`;
        if (isLocked) bracketsHtml += `<div class="focus-lock-marker" style="left:${sx}px;top:${sy}px"></div>`;
      } else if (isPri) {
        const targetYaw = Math.atan2(-(e.position.x - this.player.position.x), -(e.position.z - this.player.position.z));
        const ang = offscreenAngle(camYaw, targetYaw);
        const cx = w / 2;
        const cy = h / 2;
        const r = Math.min(w, h) * 0.36;
        const ax = cx + Math.sin(ang) * r;
        const ay = cy - Math.cos(ang) * r * 0.7;
        arrowsHtml += `<div class="threat-arrow" style="left:${ax}px;top:${ay}px">▲</div>`;
      }
    }
    // boss core brackets
    if (this.levActive) {
      for (const core of this.leviathan.cores) {
        if (!core.alive) continue;
        const proj = core.worldPos.clone().project(this.renderer.camera);
        if (proj.z > 1) continue;
        const sx = (proj.x * 0.5 + 0.5) * w;
        const sy = (-proj.y * 0.5 + 0.5) * h;
        if (sx > 40 && sx < w - 40 && sy > 40 && sy < h - 40) {
          bracketsHtml += `<div class="priority-bracket" style="left:${sx}px;top:${sy}px;width:84px;height:84px"></div>`;
        }
      }
    }
    if (this.sovActive && this.sovereign.alive) {
      const proj = this.sovereign.position.clone().project(this.renderer.camera);
      if (proj.z <= 1) {
        const sx = (proj.x * 0.5 + 0.5) * w;
        const sy = (-proj.y * 0.5 + 0.5) * h;
        if (sx > 40 && sx < w - 40 && sy > 40 && sy < h - 40) {
          bracketsHtml += `<div class="priority-bracket" style="left:${sx}px;top:${sy}px;width:72px;height:72px"></div>`;
        }
      }
    }

    this.ui.updateHUD(hud, arrowsHtml, bracketsHtml);

    // touch stick visual
    if (this.isTouchDevice()) {
      this.ui.updateStickVisual(this.input.state.touchMove.x, this.input.state.touchMove.y, this.input.state.touchActive);
    }
  }

  // ================= photo & replay =================
  private enterPhotoMode(): void {
    if (this.mode !== 'mission' && this.mode !== 'endless' && this.mode !== 'daily') return;
    this.pausedFrom = this.mode;
    this.mode = 'photo';
    this.input.exitPointerLock();
    this.combat.setFocus(false);
    this.cameraDir.mode = 'photo';
    this.cameraDir.photoPos.copy(this.cameraDir.camera.position);
    this.cameraDir.photoYaw = Math.atan2(this.cameraDir.camera.position.x - this.player.position.x, this.cameraDir.camera.position.z - this.player.position.z);
    this.cameraDir.photoPitch = -0.1;
    this.renderer.setDOF(true, this.player.position.distanceTo(this.cameraDir.camera.position), 4);
    this.ui.show('photo');
    this.audio.uiClick();
  }

  private exitPhotoMode(): void {
    if (this.mode !== 'photo') return;
    // save shot
    const gl = document.getElementById('gl') as HTMLCanvasElement;
    const shot = document.createElement('canvas');
    shot.width = gl.width; shot.height = gl.height;
    const g = shot.getContext('2d');
    if (g) { try { g.drawImage(gl, 0, 0); } catch { /* noop */ } }
    this.ui.setLastScreenshot(shot);
    this.renderer.setDOF(false);
    this.mode = this.pausedFrom === 'mission' || this.pausedFrom === 'endless' || this.pausedFrom === 'daily' ? this.pausedFrom : 'mission';
    this.cameraDir.mode = 'chase';
    this.ui.show('hud');
    this.requestLockSoon();
    this.audio.uiClick();
  }

  private updatePhoto(dt: number, input: ReturnType<InputSystem['poll']>): void {
    const cam = this.cameraDir;
    const speed = 26 * dt;
    const fwd = new THREE.Vector3(Math.sin(cam.photoYaw) * Math.cos(cam.photoPitch), Math.sin(cam.photoPitch), Math.cos(cam.photoYaw) * Math.cos(cam.photoPitch));
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    if (input.thrust > 0) cam.photoPos.addScaledVector(fwd, speed);
    if (input.thrust < 0) cam.photoPos.addScaledVector(fwd, -speed);
    if (input.strafe !== 0) cam.photoPos.addScaledVector(right, input.strafe * speed);
    if (input.rise) cam.photoPos.y += speed;
    if (input.fall) cam.photoPos.y -= speed;
    cam.photoYaw -= input.steerX * 0.004;
    cam.photoPitch = THREE.MathUtils.clamp(cam.photoPitch + input.steerY * 0.003, -1.2, 1.2);
    cam.update(dt, this.player.position, this.player.forward, 0, {
      boosting: false, focus: false, baseFov: 68, reduceMotion: true,
    });
    this.renderer.setDOF(true, cam.photoPos.distanceTo(this.player.position), 4);
  }

  private startReplay(): void {
    if (!this.recorder.startPlayback()) return;
    this.mode = 'replay';
    this.input.exitPointerLock();
    this.clock.pin(0.45);
    this.ui.show('none');
    this.cameraDir.mode = 'replay';
    this.audio.uiClick();
    this.ui.killFeedEntry('REPLAY CAM — press R to exit', 'gold');
  }

  private stopReplay(): void {
    this.recorder.stopPlayback();
    this.clock.pin(null);
    this.recorder.clear();
    this.mode = 'mission';
    this.cameraDir.mode = 'chase';
    this.ui.show('hud');
    this.requestLockSoon();
  }

  private updateReplayPlayback(_dt: number): void {
    const u = this.recorder.update(_dt);
    if (!u) { this.stopReplay(); return; }
    const s = this.recorder.sampleAt(u.t);
    if (!s) return;
    const { a, b, f } = s;
    const playerPos = a.playerPos.clone().lerp(b.playerPos, f);
    const camPos = a.cameraPos.clone().lerp(b.cameraPos, f);
    // cinematic orbit: drift camera around the recorded action point
    const orbitR = 26;
    const ang = this.elapsed * 0.25;
    const orbitPos = playerPos.clone().add(new THREE.Vector3(Math.cos(ang) * orbitR, 8 + Math.sin(this.elapsed * 0.4) * 3, Math.sin(ang) * orbitR));
    const blended = camPos.lerp(orbitPos, 0.35);
    this.cameraDir.setReplayPosition(blended, playerPos.clone().add(new THREE.Vector3(0, 2, 0)));
    // pose enemies from recording (transforms only; visuals stay live entities)
    for (const e of this.enemies.live()) {
      const ea = a.enemies.get(e.id);
      const eb = b.enemies.get(e.id);
      if (ea && eb) {
        e.position.copy(ea.pos.clone().lerp(eb.pos, f));
      }
    }
    void playerPos;
    if (u.done) this.stopReplay();
  }

  private recordReplayFrame(): void {
    const enemies = new Map<number, { pos: THREE.Vector3; quat: THREE.Quaternion; alive: boolean }>();
    for (const e of this.enemies.live()) {
      enemies.set(e.id, { pos: e.position.clone(), quat: e.group.quaternion.clone(), alive: e.alive });
    }
    this.recorder.record(1 / 60, {
      t: this.elapsed,
      playerPos: this.player.position.clone(),
      playerQuat: this.player.group.quaternion.clone(),
      enemies,
      cameraPos: this.renderer.camera.position.clone(),
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
  }
}
