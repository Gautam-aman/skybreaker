/** Game clock with slow-motion and hit-stop, driven by raw frame dt.
 * Focus mode pins scale to 0.3; big kills trigger brief hit-stop (scale 0)
 * and slow-mo pulses (0.25x). All timers run on real time. */
export class GameClock {
  scale = 1;
  private pinnedScale: number | null = null;
  private slowmoScale = 1;
  private slowmoTimer = 0;
  private hitStopTimer = 0;
  private elapsed = 0;

  get time(): number {
    return this.elapsed;
  }

  /** Focus mode: hold a fixed scale until released. */
  pin(scale: number | null): void {
    this.pinnedScale = scale;
  }

  slowmo(durationSec: number, scale = 0.25): void {
    this.slowmoScale = scale;
    this.slowmoTimer = Math.max(this.slowmoTimer, durationSec);
  }

  hitStop(durationSec: number): void {
    this.hitStopTimer = Math.max(this.hitStopTimer, durationSec);
  }

  /** Returns scaled dt for this frame. */
  update(rawDt: number): number {
    const dt = Math.min(rawDt, 0.05);
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      this.scale = 0.05;
      if (this.hitStopTimer <= 0) this.scale = this.currentBaseScale();
      return dt * 0.05;
    }
    if (this.slowmoTimer > 0) {
      this.slowmoTimer -= dt;
      this.scale = this.slowmoScale;
      if (this.slowmoTimer <= 0) this.scale = this.pinnedScale ?? 1;
    } else {
      this.scale = this.pinnedScale ?? 1;
    }
    this.elapsed += dt * this.scale;
    return dt * this.scale;
  }

  private currentBaseScale(): number {
    if (this.slowmoTimer > 0) return this.slowmoScale;
    return this.pinnedScale ?? 1;
  }
}
