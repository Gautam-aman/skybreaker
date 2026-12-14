import * as THREE from 'three';

export interface ReplayFrame {
  t: number;
  playerPos: THREE.Vector3;
  playerQuat: THREE.Quaternion;
  /** enemy id -> pos/quat snapshot */
  enemies: Map<number, { pos: THREE.Vector3; quat: THREE.Quaternion; alive: boolean }>;
  cameraPos: THREE.Vector3;
}

/** Ring-buffer recorder of the last 10 s of entity transforms (~30 Hz).
 * Pressing R replays them with a cinematic orbit camera + slow-mo. */
export class ReplayRecorder {
  private frames: ReplayFrame[] = [];
  private maxFrames = 300; // 10 s @ 30 Hz
  private accumulator = 0;
  playing = false;
  private playT = 0;

  record(dt: number, frame: ReplayFrame): void {
    if (this.playing) return;
    this.accumulator += dt;
    if (this.accumulator < 1 / 30) return;
    this.accumulator = 0;
    this.frames.push(frame);
    if (this.frames.length > this.maxFrames) this.frames.shift();
  }

  get duration(): number {
    if (this.frames.length < 2) return 0;
    return this.frames[this.frames.length - 1]!.t - this.frames[0]!.t;
  }

  get hasReplay(): boolean {
    return this.frames.length > 10;
  }

  startPlayback(): boolean {
    if (!this.hasReplay) return false;
    this.playing = true;
    this.playT = 0;
    return true;
  }

  stopPlayback(): void {
    this.playing = false;
  }

  /** Advance playback; returns interpolated poses or null when finished. */
  update(dt: number): { t: number; progress: number; done: boolean } | null {
    if (!this.playing) return null;
    this.playT += dt * 0.45; // cinematic slow-mo playback
    const frames = this.frames;
    if (frames.length === 0) return null;
    const start = frames[0]!.t;
    const target = start + this.playT;
    const last = frames[frames.length - 1]!;
    if (target >= last.t) {
      this.playing = false;
      return { t: last.t, progress: 1, done: true };
    }
    // binary search surrounding frame
    let lo = 0;
    let hi = frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid]!.t < target) lo = mid + 1;
      else hi = mid;
    }
    const b = frames[lo]!;
    const a = frames[Math.max(0, lo - 1)]!;
    const span = Math.max(0.0001, b.t - a.t);
    const f = THREE.MathUtils.clamp((target - a.t) / span, 0, 1);
    void f;
    return { t: target, progress: (target - start) / Math.max(0.001, last.t - start), done: false };
  }

  /** Interpolated frame lookup for playback application. */
  sampleAt(targetT: number): { a: ReplayFrame; b: ReplayFrame; f: number } | null {
    const frames = this.frames;
    if (frames.length < 2) return null;
    let lo = 0;
    let hi = frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid]!.t < targetT) lo = mid + 1;
      else hi = mid;
    }
    const b = frames[lo]!;
    const a = frames[Math.max(0, lo - 1)]!;
    const f = THREE.MathUtils.clamp((targetT - a.t) / Math.max(0.0001, b.t - a.t), 0, 1);
    return { a, b, f };
  }

  clear(): void {
    this.frames = [];
    this.playing = false;
  }
}
