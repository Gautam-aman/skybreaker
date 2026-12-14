import * as THREE from 'three';
import { RNG } from '../core/rng';
import type { MissionDefinition } from './definitions';
import { freshStats, evaluateMission, type MissionStats } from './objectives';
import type { EnemyKind } from '../systems/threatlock';

export type SpawnRequest = (kind: EnemyKind, at: THREE.Vector3, waypoint: THREE.Vector3) => boolean;

export interface RunContext {
  playerPos: THREE.Vector3;
  spawn: SpawnRequest;
  liveCount: () => number;
  civilianZone: THREE.Vector3 | null;
  /** Raise a spawn clear of buildings (city-aware spawn clearance). */
  clearHeight?: (x: number, y: number, z: number) => number;
}

/**
 * Mission runner: schedules waves (timed or clear-gated), tracks stats,
 * detects completion. Boss missions delegate spawning to boss controllers
 * (runner still tracks time/score via shared stats object).
 */
export class MissionRunner {
  def: MissionDefinition;
  stats: MissionStats;
  private rng: RNG;
  private waveIndex = 0;
  private waveTimer = 0;
  private started = false;
  private finished = false;
  onObjectiveChanged: ((progress: number, mainDone: boolean) => void) | null = null;
  onComplete: (() => void) | null = null;
  /** escort shuttles handled by game layer; runner reads stats */
  shuttlePositions = new Map<number, THREE.Vector3>();

  constructor(def: MissionDefinition, seed: number | string) {
    this.def = def;
    this.rng = new RNG(seed);
    this.stats = freshStats({ shuttlesTotal: def.evacShuttles ?? 0 });
  }

  start(): void {
    this.started = true;
    this.waveIndex = 0;
    this.waveTimer = this.def.waves[0]?.delay ?? 2;
  }

  get running(): boolean {
    return this.started && !this.finished;
  }

  update(dt: number, ctx: RunContext): void {
    if (!this.running) return;
    this.stats.timeSec += dt;

    // Wave scheduling
    if (this.waveIndex < this.def.waves.length) {
      const wave = this.def.waves[this.waveIndex]!;
      this.waveTimer -= dt;
      const gatedOpen = !wave.clearGated || ctx.liveCount() <= 2;
      if (this.waveTimer <= 0 && gatedOpen) {
        this.spawnWave(wave.kind, wave.count, ctx);
        this.waveIndex++;
        const next = this.def.waves[this.waveIndex];
        this.waveTimer = next ? next.delay : 0;
      }
    }

    // Completion check
    const ev = evaluateMission(this.def, this.stats);
    this.onObjectiveChanged?.(ev.mainProgress, ev.mainDone);
    if (ev.completed && !this.finished) {
      this.finished = true;
      this.onComplete?.();
    }
  }

  private spawnWave(kind: EnemyKind, count: number, ctx: RunContext): void {
    for (let i = 0; i < count; i++) {
      const ang = this.rng.range(0, Math.PI * 2);
      const rad = this.rng.range(220, 380);
      const at = new THREE.Vector3(
        ctx.playerPos.x + Math.cos(ang) * rad,
        ctx.playerPos.y + this.rng.range(6, 60),
        ctx.playerPos.z + Math.sin(ang) * rad,
      );
      at.y = Math.max(at.y, 26);
      if (ctx.clearHeight) at.y = ctx.clearHeight(at.x, at.y, at.z);
      const waypoint = ctx.civilianZone
        ? ctx.civilianZone.clone()
        : ctx.playerPos.clone();
      ctx.spawn(kind, at, waypoint);
    }
  }

  /** Force-finish (boss missions / endless hand-off). */
  finish(): void {
    this.finished = true;
  }

  get progress(): number {
    return evaluateMission(this.def, this.stats).mainProgress;
  }

  get complete(): boolean {
    return evaluateMission(this.def, this.stats).completed;
  }
}
