import * as THREE from 'three';
import type { Enemy } from '../entities/enemies/enemy';
import { ENEMY_CONFIG } from '../entities/enemies/config';
import { selectThreats, type ThreatCandidate } from './threatlock';
import { ComboSystem } from './combo';
import type { GameClock } from '../core/time';

export interface KillResult {
  enemy: Enemy;
  wasPriority: boolean;
  score: number;
  tierBefore: number;
  bigKill: boolean;
}

export interface CombatEvents {
  onKill(result: KillResult): void;
  onHitEnemy(enemy: Enemy, pos: THREE.Vector3): void;
  onShieldHit(bearer: Enemy, pos: THREE.Vector3): void;
  onPlayerDamaged(amount: number, fromPos: THREE.Vector3 | null): void;
  onTierUp(tier: number): void;
  onFocusKillChain(count: number): void;
}

/**
 * Combat orchestration: Threat Lock refresh, blaster raycasts (spatial-hash
 * accelerated by the game loop), scoring/combo accounting, Focus locks and
 * the ultimate charge. Pure-ish logic lives in combo/threatlock (tested);
 * this class wires entities to rules.
 */
export class CombatSystem {
  combo = new ComboSystem();
  priorityIds = new Set<number>();
  primaryId: number | null = null;
  score = 0;
  kills = 0;
  priorityKills = 0;
  shotsFired = 0;
  shotsHit = 0;
  focusEnergy = 0.65; // 0..1
  ultimateCharge = 0; // 0..1
  focusLocks: Enemy[] = [];
  focusActive = false;
  private clock: GameClock;
  private events: CombatEvents;

  constructor(clock: GameClock, events: CombatEvents) {
    this.clock = clock;
    this.events = events;
  }

  reset(): void {
    this.combo.reset();
    this.priorityIds.clear();
    this.primaryId = null;
    this.score = 0;
    this.kills = 0;
    this.priorityKills = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.focusEnergy = 0.65;
    this.ultimateCharge = 0;
    this.focusLocks = [];
    this.focusActive = false;
  }

  refreshThreats(live: Enemy[], playerPos: THREE.Vector3, civilianZone: THREE.Vector3 | null): void {
    const candidates: ThreatCandidate[] = live.map((e) => e.toCandidate(playerPos, civilianZone));
    const sel = selectThreats(candidates, 3);
    this.priorityIds = sel.priorityIds;
    this.primaryId = sel.primaryId;
  }

  isPriority(enemy: Enemy): boolean {
    return this.priorityIds.has(enemy.id);
  }

  /** Damage an enemy from blasters/missiles. Returns kill info if it died. */
  damageEnemy(
    enemy: Enemy,
    amount: number,
    shieldBearer: Enemy | null,
    byFocusMissile = false,
  ): KillResult | null {
    const wasPriority = this.isPriority(enemy);
    const wasShielded = shieldBearer !== null && shieldBearer !== enemy && shieldBearer.shieldActive &&
      enemy.position.distanceTo(shieldBearer.position) < 16;
    const outcome = wasShielded ? enemy.applyDamage(amount, shieldBearer) : enemy.applyDamage(amount, null);
    if (outcome === 'shield') {
      this.events.onShieldHit(shieldBearer!, enemy.position.clone());
      this.addUltimate(0.02);
      return null;
    }
    if (outcome === 'dead') {
      return this.registerKill(enemy, wasPriority, wasShielded, byFocusMissile);
    }
    this.events.onHitEnemy(enemy, enemy.position.clone());
    this.addUltimate(0.008);
    this.focusEnergy = Math.min(1, this.focusEnergy + 0.01);
    return null;
  }

  private registerKill(enemy: Enemy, wasPriority: boolean, _wasShielded: boolean, byFocusMissile: boolean): KillResult {
    const cfg = ENEMY_CONFIG[enemy.kind as keyof typeof ENEMY_CONFIG];
    const base = cfg ? cfg.score : 300;
    const tierBefore = this.combo.tier;
    const priorityAlive = this.priorityIds.size > 0 && !wasPriority;
    this.combo.addKill(wasPriority, this.priorityIds.size > 0);
    const mult = this.combo.multiplier;
    const gained = Math.round(base * mult * (wasPriority ? 2 : 1));
    this.score += gained;
    this.kills++;
    if (wasPriority) this.priorityKills++;
    this.focusEnergy = Math.min(1, this.focusEnergy + (wasPriority ? 0.22 : 0.06));
    this.addUltimate(wasPriority ? 0.09 : 0.035);
    if (byFocusMissile) this.events.onFocusKillChain(this.focusLocks.length);
    if (this.combo.tier > tierBefore) this.events.onTierUp(this.combo.tier);
    const big = wasPriority || enemy.kind === 'gunship' || enemy.kind === 'bomber';
    void priorityAlive;
    if (big) this.clock.hitStop(0.045);
    // Remove from priority set until next refresh
    this.priorityIds.delete(enemy.id);
    const result: KillResult = { enemy, wasPriority, score: gained, tierBefore, bigKill: big };
    this.events.onKill(result);
    return result;
  }

  addUltimate(amount: number): void {
    this.ultimateCharge = Math.min(1, this.ultimateCharge + amount);
  }

  consumeUltimate(): boolean {
    if (this.ultimateCharge < 1) return false;
    this.ultimateCharge = 0;
    return true;
  }

  /** Focus mode entry/exit (drives GameClock pin + FX desaturation).
   * Locks are intentionally NOT cleared here: releaseFocusLocks() copies and
   * clears them, so draining/releasing RMB still fires the missiles. */
  setFocus(on: boolean): void {
    if (on === this.focusActive) return;
    if (on && this.focusEnergy < 0.18) return;
    this.focusActive = on;
    this.clock.pin(on ? 0.3 : null);
  }

  update(dt: number, focusHeld: boolean): void {
    if (focusHeld && !this.focusActive && this.focusEnergy >= 0.18) this.setFocus(true);
    if (!focusHeld && this.focusActive) this.setFocus(false);
    if (this.focusActive) {
      this.focusEnergy = Math.max(0, this.focusEnergy - dt * 0.22);
      if (this.focusEnergy <= 0.01) this.setFocus(false);
    } else {
      this.focusEnergy = Math.min(1, this.focusEnergy + dt * 0.045);
    }
    this.combo.update(dt, this.priorityIds.size > 0);
  }

  /** Toggle a Focus lock (called on fire-button press while in Focus). */
  toggleFocusLock(enemy: Enemy): boolean {
    if (!this.focusActive) return false;
    const idx = this.focusLocks.indexOf(enemy);
    if (idx >= 0) {
      this.focusLocks.splice(idx, 1);
      return false;
    }
    if (this.focusLocks.length >= 4) return false;
    this.focusLocks.push(enemy);
    return true;
  }

  /** Release Focus missiles: returns locked targets (game fires missiles). */
  releaseFocusLocks(): Enemy[] {
    const locks = [...this.focusLocks];
    this.focusLocks = [];
    this.setFocus(false);
    return locks;
  }

  get accuracy(): number {
    return this.shotsFired > 0 ? this.shotsHit / this.shotsFired : 0;
  }
}
