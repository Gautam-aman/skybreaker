/** HUD model: pure helpers for arcs, combo label, and damage flash — the DOM
 * writes live in ui.ts; these are unit-tested. */

export function arcDash(frac: number, circumference: number): number {
  const f = Math.max(0, Math.min(1, frac));
  return f * circumference;
}

export function comboLabel(tier: number, timerFrac: number): string {
  if (tier <= 0) return '';
  if (tier >= 3) return 'UNSTOPPABLE';
  return timerFrac > 0 ? `x${[1, 2, 4, 8][tier]}` : '';
}

export function lowHealthPulse(hullFrac: number, time: number): number {
  if (hullFrac > 0.3) return 0;
  const beat = Math.sin(time * 5.2) > 0.4 ? 1 : 0.25;
  return (0.3 - hullFrac) / 0.3 * beat;
}

/** Off-screen indicator angle for a world direction relative to camera yaw. */
export function offscreenAngle(camYaw: number, targetYaw: number): number {
  let d = targetYaw - camYaw;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d; // -PI..PI, 0 = ahead
}

export function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatScore(n: number): string {
  return Math.floor(n).toLocaleString('en-US');
}
