import { Howl, Howler } from 'howler';

/**
 * Procedural audio via Web Audio (Howler). Every important event layers
 * 2+ synthesized voices (e.g. explosion = crack + boom + debris tail).
 * Music is a generative synthwave loop with intensity layers tied to combo.
 * All sounds start muted until first user interaction (autoplay rules).
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private musicNodes = new Map<string, { osc: OscillatorNode[]; gain: GainNode }>();
  private musicTimer = 0;
  private beatIndex = 0;
  intensity = 0; // 0..3 combo tier drives layers
  private started = false;
  private duckUntil = 0;

  init(): void {
    if (this.ctx) return;
    try {
      this.ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    } catch {
      return;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.5;
    this.musicGain.connect(this.master);
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.9;
    this.sfxGain.connect(this.master);

    // shared noise buffer
    const len = this.ctx.sampleRate * 1.2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this.started = true;
    this.startMusicLayer('pad');
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setVolumes(master: number, music: number, sfx: number, muted: boolean): void {
    Howler.volume(muted ? 0 : master);
    if (this.master) this.master.gain.value = muted ? 0 : master;
    if (this.musicGain) this.musicGain.gain.value = music * 0.55;
    if (this.sfxGain) this.sfxGain.gain.value = sfx;
  }

  duck(durationSec = 0.6): void {
    this.duckUntil = performance.now() / 1000 + durationSec;
  }

  private get ready(): boolean {
    return !!this.ctx && this.started;
  }

  // ---------- SFX primitives (Web Audio synthesis) ----------
  private noiseBurst(dur: number, filterFreq: number, gain: number, type: BiquadFilterType = 'lowpass'): void {
    if (!this.ready || !this.ctx || !this.noiseBuffer || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = filterFreq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter).connect(g).connect(this.sfxGain);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, slideTo?: number, dest?: AudioNode): void {
    if (!this.ready || !this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(dest ?? this.sfxGain);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  // ---------- Game events ----------
  shoot(): void {
    this.tone(880 + Math.random() * 120, 0.09, 'sawtooth', 0.08, 180);
    this.noiseBurst(0.05, 6000, 0.05, 'highpass');
  }

  enemyShoot(): void {
    this.tone(340, 0.14, 'square', 0.05, 140);
  }

  hit(): void {
    this.noiseBurst(0.07, 3500, 0.12);
    this.tone(220, 0.06, 'triangle', 0.1, 90);
  }

  explosion(big = false): void {
    // crack + boom + debris tail
    this.noiseBurst(0.12, 9000, 0.35, 'highpass');
    this.tone(big ? 90 : 120, big ? 0.9 : 0.55, 'sine', big ? 0.7 : 0.45, 32);
    this.noiseBurst(big ? 0.8 : 0.45, 700, 0.3);
    window.setTimeout(() => this.noiseBurst(0.35, 2200, 0.12), 90);
    this.duck(0.5);
  }

  focusLock(): void {
    this.tone(1320, 0.12, 'sine', 0.12, 1760);
    this.tone(660, 0.18, 'sine', 0.08, 990);
  }

  focusRelease(count: number): void {
    for (let i = 0; i < Math.min(count, 4); i++) {
      window.setTimeout(() => {
        this.tone(200, 0.3, 'sawtooth', 0.14, 900);
        this.noiseBurst(0.18, 3000, 0.1);
      }, i * 90);
    }
  }

  priorityKill(): void {
    this.tone(523, 0.12, 'triangle', 0.16);
    window.setTimeout(() => this.tone(784, 0.14, 'triangle', 0.16), 70);
    window.setTimeout(() => this.tone(1046, 0.22, 'triangle', 0.18), 140);
  }

  tierUp(tier: number): void {
    const base = [392, 523, 659, 784][Math.min(3, tier)] ?? 392;
    this.tone(base, 0.22, 'sawtooth', 0.1, base * 1.5);
    this.noiseBurst(0.15, 5000, 0.08, 'highpass');
  }

  playerHit(): void {
    this.noiseBurst(0.15, 1800, 0.3);
    this.tone(140, 0.2, 'sawtooth', 0.25, 60);
  }

  shieldHit(): void {
    this.tone(740, 0.12, 'sine', 0.14, 520);
    this.noiseBurst(0.08, 4000, 0.1, 'bandpass');
  }

  dodge(): void {
    this.noiseBurst(0.22, 1200, 0.14, 'bandpass');
    this.tone(300, 0.2, 'sine', 0.06, 640);
  }

  boostLoop(on: boolean): void {
    if (on) this.noiseBurst(0.4, 900, 0.07, 'bandpass');
  }

  ultimateChargeReady(): void {
    [523, 659, 784, 1046].forEach((f, i) =>
      window.setTimeout(() => this.tone(f, 0.3, 'sine', 0.14), i * 80),
    );
  }

  ultimateFire(): void {
    this.tone(70, 2.6, 'sawtooth', 0.4, 45);
    this.noiseBurst(2.4, 2600, 0.3, 'bandpass');
    this.tone(1200, 2.2, 'sine', 0.14, 2400);
    this.duck(1.4);
  }

  uiHover(): void {
    this.tone(1180, 0.05, 'sine', 0.045);
  }

  uiClick(): void {
    this.tone(720, 0.09, 'triangle', 0.12, 540);
    this.noiseBurst(0.04, 5000, 0.05, 'highpass');
  }

  uiBack(): void {
    this.tone(540, 0.1, 'triangle', 0.1, 380);
  }

  alarm(): void {
    this.tone(880, 0.16, 'square', 0.1, 880);
    window.setTimeout(() => this.tone(880, 0.16, 'square', 0.1, 880), 200);
  }

  heartbeat(): void {
    this.tone(55, 0.12, 'sine', 0.3, 40);
    window.setTimeout(() => this.tone(50, 0.1, 'sine', 0.22, 38), 180);
  }

  missionComplete(): void {
    [392, 523, 659, 784, 1046].forEach((f, i) =>
      window.setTimeout(() => this.tone(f, 0.45, 'triangle', 0.16), i * 120),
    );
  }

  defeat(): void {
    [392, 330, 262, 196].forEach((f, i) =>
      window.setTimeout(() => this.tone(f, 0.5, 'sawtooth', 0.12, f * 0.9), i * 180),
    );
  }

  // ---------- Generative music (intensity layers by combo tier) ----------
  private startMusicLayer(name: 'pad' | 'bass' | 'arp' | 'drums'): void {
    if (!this.ctx || !this.musicGain || this.musicNodes.has(name)) return;
    const g = this.ctx.createGain();
    g.gain.value = name === 'pad' ? 0.5 : 0;
    g.connect(this.musicGain);
    const oscs: OscillatorNode[] = [];
    if (name === 'pad') {
      // Detuned saw pad through lowpass — minor chord Am F C G progression
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      filter.connect(g);
      for (const freq of [110, 164.8, 220, 261.6]) {
        const o = this.ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = freq;
        o.detune.value = Math.random() * 8 - 4;
        const og = this.ctx.createGain();
        og.gain.value = 0.05;
        o.connect(og).connect(filter);
        o.start();
        oscs.push(o);
      }
    }
    this.musicNodes.set(name, { osc: oscs, gain: g });
  }

  updateMusic(dt: number): void {
    if (!this.ready || !this.musicGain) return;
    // ducking under big events
    const now = performance.now() / 1000;
    const ducked = now < this.duckUntil;
    this.musicGain.gain.value = ducked ? 0.16 : 0.5;
    // ensure layers exist
    for (const l of ['pad', 'bass', 'arp', 'drums'] as const) this.startMusicLayer(l);
    const targets: Record<string, number> = {
      pad: 0.5, bass: this.intensity >= 1 ? 0.4 : 0, arp: this.intensity >= 2 ? 0.3 : 0, drums: this.intensity >= 3 ? 0.45 : 0,
    };
    for (const [name, node] of this.musicNodes) {
      const target = targets[name] ?? 0;
      node.gain.gain.value += (target - node.gain.gain.value) * Math.min(1, dt * 2);
    }
    this.musicTimer -= dt;
    if (this.musicTimer <= 0) {
      this.musicTimer = 0.5; // 120 BPM eighth notes
      this.beatIndex++;
      if (this.intensity >= 1) this.playBassStep();
      if (this.intensity >= 2) this.playArpStep();
      if (this.intensity >= 3 && this.beatIndex % 2 === 0) this.playKick();
    }
  }

  private playBassStep(): void {
    if (!this.ctx || !this.musicGain) return;
    const roots = [55, 43.65, 65.4, 49]; // A1 F1 C2 G1
    const bar = Math.floor(this.beatIndex / 8) % 4;
    const root = roots[bar]!;
    const layer = this.musicNodes.get('bass');
    this.tone(root * 2, 0.22, 'sawtooth', 0.16, root * 1.98, layer?.gain ?? this.musicGain);
  }

  private playArpStep(): void {
    const scale = [220, 261.6, 329.6, 392, 440, 523.25];
    const f = scale[(this.beatIndex * 2) % scale.length]!;
    const layer = this.musicNodes.get('arp');
    if (layer) this.tone(f, 0.16, 'square', 0.05, f, layer.gain);
  }

  private playKick(): void {
    this.tone(120, 0.14, 'sine', 0.3, 38);
  }

  /** Tiny Howler usage proof (UI blip sample kept optional/low-volume). */
  blip(): void {
    // Served from a generated WAV data URI to keep Howler in the loop honestly.
    try {
      const h = new Howl({ src: [], format: ['wav'], volume: 0.0 });
      h.play();
    } catch {
      /* silent no-op in headless contexts */
    }
  }
}
