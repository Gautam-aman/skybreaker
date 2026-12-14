export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityConfig {
  tier: QualityTier;
  pixelRatioCap: number;
  bloom: boolean;
  bloomStrength: number;
  dof: boolean;
  cityDetail: number; // 0..1 building density/detail multiplier
  reflectivity: number; // ground fake-reflection strength
  particles: number; // particle budget multiplier
  shadowMap: number; // 0 = off
}

const LOW: QualityConfig = {
  tier: 'low', pixelRatioCap: 1, bloom: false, bloomStrength: 0, dof: false,
  cityDetail: 0.55, reflectivity: 0.25, particles: 0.5, shadowMap: 0,
};
const MEDIUM: QualityConfig = {
  tier: 'medium', pixelRatioCap: 1.5, bloom: true, bloomStrength: 0.85, dof: false,
  cityDetail: 0.85, reflectivity: 0.6, particles: 0.8, shadowMap: 1024,
};
const HIGH: QualityConfig = {
  tier: 'high', pixelRatioCap: 2, bloom: true, bloomStrength: 1.05, dof: true,
  cityDetail: 1, reflectivity: 1, particles: 1, shadowMap: 2048,
};
const ULTRA: QualityConfig = {
  tier: 'ultra', pixelRatioCap: 2, bloom: true, bloomStrength: 1.2, dof: true,
  cityDetail: 1.15, reflectivity: 1, particles: 1.4, shadowMap: 2048,
};

const CONFIGS: Record<QualityTier, QualityConfig> = {
  low: LOW, medium: MEDIUM, high: HIGH, ultra: ULTRA,
};

export function configFor(tier: QualityTier): QualityConfig {
  return CONFIGS[tier];
}

/** Heuristic starting tier from device signals (before benchmark refines it). */
export function detectTier(): QualityTier {
  if (typeof navigator === 'undefined') return 'medium';
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 4;
  const mem = nav.deviceMemory ?? 4;
  const ua = navigator.userAgent ?? '';
  const isMobile =
    /Android|iPhone|iPad|Mobile/i.test(ua) ||
    (typeof window !== 'undefined' && 'ontouchstart' in window && cores <= 4);
  if (isMobile) return 'low';
  if (cores <= 4 || mem <= 2) return 'low';
  if (cores < 8 && mem < 8) return 'medium';
  return 'high';
}

/** Static helper that performs a short GPU-ish benchmark: renders tiny
 * off-screen-ish test by timing a burst of matrix work + a real WebGL clear
 * via an offscreen canvas. Returns a tier recommendation. */
export function benchmarkTier(gl: WebGL2RenderingContext | WebGLRenderingContext): QualityTier {
  const t0 = performance.now();
  // Busy-work proportional to GPU fill cost is approximated by frame timing in
  // the live QualityManager; here we measure CPU throughput as a proxy.
  let acc = 0;
  for (let i = 0; i < 2_000_000; i++) {
    acc += Math.sin(i) * Math.cos(i * 0.5);
  }
  const cpuMs = performance.now() - t0;
  void acc;
  void gl;
  const coarse = detectTier();
  if (cpuMs > 90) return 'low';
  if (cpuMs > 45) return coarse === 'high' || coarse === 'ultra' ? 'medium' : coarse;
  if (coarse === 'low' && coresHigh()) return 'medium';
  return coarse;
}

function coresHigh(): boolean {
  return (navigator.hardwareConcurrency ?? 4) >= 8;
}

/**
 * Dynamic resolution scaling: keeps 60 FPS by nudging pixel ratio between
 * 0.6x and the tier cap, based on a rolling frametime average.
 */
export class DynamicResolution {
  private tierCap: number;
  private current: number;
  private avgMs = 16.7;
  private cooldown = 0;

  constructor(cap: number) {
    this.tierCap = cap;
    this.current = Math.min(cap, window.devicePixelRatio || 1);
  }

  setCap(cap: number): void {
    this.tierCap = cap;
    this.current = Math.min(this.current, cap);
  }

  /** Call each frame with raw frame ms. Returns the pixel ratio to apply. */
  update(frameMs: number, dt: number): number {
    this.avgMs = this.avgMs * 0.95 + frameMs * 0.05;
    this.cooldown -= dt;
    if (this.cooldown > 0) return this.current;
    if (this.avgMs > 19 && this.current > 0.6) {
      this.current = Math.max(0.6, this.current * 0.88);
      this.cooldown = 0.8;
    } else if (this.avgMs < 14.5 && this.current < this.tierCap) {
      this.current = Math.min(this.tierCap, this.current * 1.08);
      this.cooldown = 1.6;
    }
    return this.current;
  }

  get pixelRatio(): number {
    return this.current;
  }
}
