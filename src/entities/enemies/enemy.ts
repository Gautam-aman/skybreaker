import * as THREE from 'three';
import { buildEnemy, updateVisual, type EnemyVisual } from './models';
import { ENEMY_CONFIG } from './config';
import type { EnemyKind, ThreatCandidate } from '../../systems/threatlock';
import { RNG } from '../../core/rng';

export type EnemyState =
  | 'entering'
  | 'combat'
  | 'station'
  | 'charging'
  | 'beaming'
  | 'fleeing'
  | 'carrying';

let nextId = 1;

export interface EnemyEvents {
  onShoot(origin: THREE.Vector3, dir: THREE.Vector3, damage: number, kind: EnemyKind): void;
  onBeam(origin: THREE.Vector3, target: THREE.Vector3, damage: number): void;
  onLaserTelegraph(from: THREE.Object3D, to: THREE.Vector3): void;
  onExplosion(at: THREE.Vector3, scale: number, big: boolean): void;
  onCivilianThreat(id: number, pos: THREE.Vector3): void;
}

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const fwd = new THREE.Vector3(0, 0, -1);

/**
 * One pooled enemy with steering AI per kind:
 * - Swarmer: orbit-strafe the player, occasional zip shots.
 * - Gunship: hold range, fire dodgeable volleys.
 * - Shieldbearer: keep formation center, project dome over allies.
 * - Lancer: strafe run, telegraphed charge laser (becomes Priority Threat).
 * - Bomber: beeline to the civilian zone; Priority Threat when close.
 * - Levy/Sovereign handled by boss entities (shared visual only).
 */
export class Enemy {
  readonly id = nextId++;
  readonly kind: EnemyKind;
  readonly visual: EnemyVisual;
  readonly group: THREE.Group;
  readonly velocity = new THREE.Vector3();
  hp: number;
  maxHp: number;
  alive = false;
  state: EnemyState = 'entering';
  waypoint = new THREE.Vector3();
  homePos = new THREE.Vector3();
  rng: RNG;
  /** difficulty scale 0.8..2.2 */
  difficulty = 1;
  // behavior timers
  private attackTimer = 2;
  private strafePhase = Math.random() * Math.PI * 2;
  private stationAngle = Math.random() * Math.PI * 2;
  chargeT = 0;
  /** lancer laser telegraph line handles */
  telegraphLine: THREE.Line | null = null;
  shieldActive = false;
  shieldHp = 0;
  /** distance to civilian zone (bomber) */
  zoneDistance = Infinity;
  private events: EnemyEvents | null = null;

  constructor(kind: EnemyKind) {
    this.kind = kind;
    this.visual = buildEnemy(kind);
    this.group = this.visual.group;
    this.group.visible = false;
    const cfg = kind in ENEMY_CONFIG ? ENEMY_CONFIG[kind as keyof typeof ENEMY_CONFIG] : null;
    this.hp = this.maxHp = cfg ? cfg.hp : 40;
    this.rng = new RNG(this.id * 7919 + 13);
  }

  get cfg() {
    return ENEMY_CONFIG[this.kind as keyof typeof ENEMY_CONFIG] ?? null;
  }

  get position(): THREE.Vector3 {
    return this.group.position;
  }

  get radius(): number {
    return this.visual.radius;
  }

  setEvents(events: EnemyEvents): void {
    this.events = events;
  }

  spawn(at: THREE.Vector3, waypoint: THREE.Vector3, difficulty = 1): void {
    this.difficulty = difficulty;
    const cfg = this.cfg;
    this.maxHp = Math.round((cfg ? cfg.hp : 40) * (0.85 + difficulty * 0.35));
    this.hp = this.maxHp;
    this.alive = true;
    this.state = 'entering';
    this.group.visible = true;
    this.group.position.copy(at);
    this.homePos.copy(at);
    this.waypoint.copy(waypoint);
    this.velocity.set(0, 0, 0);
    this.attackTimer = this.rng.range(1.2, 2.6) / difficulty;
    this.chargeT = 0;
    this.shieldActive = this.kind === 'shieldbearer';
    this.shieldHp = this.kind === 'shieldbearer' ? 26 : 0;
    this.zoneDistance = Infinity;
    this.group.rotation.set(0, 0, 0);
    this.group.scale.setScalar(1);
  }

  kill(): void {
    this.alive = false;
    this.group.visible = false;
    if (this.telegraphLine) {
      this.telegraphLine.visible = false;
    }
  }

  /** Apply damage; shield dome absorbs first for Shieldbearer allies.
   * Returns 'shield' | 'hit' | 'dead'. */
  applyDamage(amount: number, shieldBearer: Enemy | null): 'shield' | 'hit' | 'dead' {
    if (!this.alive) return 'hit';
    // Dome protects nearby allies (not self beyond own hp handling)
    if (shieldBearer && shieldBearer.alive && shieldBearer !== this && shieldBearer.shieldActive) {
      if (this.position.distanceTo(shieldBearer.position) < 16) {
        shieldBearer.shieldHp -= amount;
        shieldBearer.visual.hitFlash = Math.min(1.5, shieldBearer.visual.hitFlash + 0.4);
        if (shieldBearer.shieldHp <= 0) {
          shieldBearer.shieldActive = false;
          shieldBearer.shieldHp = 0;
          this.events?.onExplosion(shieldBearer.position.clone(), 1.4, false);
          return 'shield';
        }
        return 'shield';
      }
    }
    this.hp -= amount;
    this.visual.hitFlash = Math.min(1.5, this.visual.hitFlash + 0.55);
    if (this.hp <= 0) {
      this.kill();
      return 'dead';
    }
    return 'hit';
  }

  /** Threat level 0..1 for Threat Lock scoring. */
  threatLevel(playerPos: THREE.Vector3, civilianZone: THREE.Vector3 | null): number {
    if (!this.alive) return 0;
    const dist = this.position.distanceTo(playerPos);
    const base = THREE.MathUtils.clamp(1 - dist / 320, 0.08, 0.6);
    switch (this.kind) {
      case 'shieldbearer':
        return this.shieldActive ? 0.95 : base;
      case 'lancer':
        if (this.state === 'charging') return 0.92;
        if (this.state === 'beaming') return 1;
        return base + 0.1;
      case 'bomber': {
        if (civilianZone) {
          this.zoneDistance = this.position.distanceTo(civilianZone);
          if (this.zoneDistance < 110) return THREE.MathUtils.clamp(1 - this.zoneDistance / 110 + 0.55, 0, 1);
          return base + 0.15;
        }
        return base + 0.1;
      }
      case 'gunship':
        return base + 0.12;
      case 'leviathan-core':
      case 'sovereign':
        return 1;
      default:
        return base;
    }
  }

  toCandidate(playerPos: THREE.Vector3, civilianZone: THREE.Vector3 | null): ThreatCandidate {
    return {
      id: this.id,
      kind: this.kind,
      threatLevel: this.threatLevel(playerPos, civilianZone),
      alive: this.alive,
      distance: this.position.distanceTo(playerPos),
      ...(this.kind === 'shieldbearer' ? { shieldActive: this.shieldActive } : {}),
    };
  }

  get isPriorityCapable(): boolean {
    return this.kind !== 'swarmer';
  }

  update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    civilianZone: THREE.Vector3 | null,
    priority: boolean,
    allies: Enemy[],
  ): void {
    if (!this.alive) return;
    const cfg = this.cfg;
    const speed = (cfg ? cfg.speed : 14) * (0.85 + this.difficulty * 0.18);
    const turn = cfg ? cfg.turnRate : 1;

    tmpV.copy(playerPos).sub(this.position);
    const distToPlayer = tmpV.length();
    tmpV.normalize();

    // --- desired velocity by kind/state
    const desired = tmpV2.set(0, 0, 0);
    let targetPoint: THREE.Vector3 | null = null;

    switch (this.kind) {
      case 'swarmer': {
        this.strafePhase += dt * 1.6;
        // orbit around player at standoff range
        const orbitR = 34;
        const ang = this.strafePhase;
        const radial = new THREE.Vector3(Math.cos(ang), Math.sin(ang * 0.7) * 0.4, Math.sin(ang))
          .multiplyScalar(orbitR);
        targetPoint = new THREE.Vector3().copy(playerPos).add(radial);
        if (this.state === 'entering' && this.position.distanceTo(targetPoint) < 20) this.state = 'combat';
        break;
      }
      case 'gunship': {
        // hold 90m station, slow strafe
        this.stationAngle += dt * 0.12;
        const hold = 95;
        targetPoint = new THREE.Vector3(
          playerPos.x + Math.cos(this.stationAngle) * hold,
          playerPos.y + 14 + Math.sin(elapsed * 0.5 + this.id) * 4,
          playerPos.z + Math.sin(this.stationAngle) * hold,
        );
        if (this.state === 'entering' && this.position.distanceTo(targetPoint) < 24) this.state = 'station';
        break;
      }
      case 'shieldbearer': {
        // drift with the pack centroid, stay behind allies
        let cx = 0, cy = 0, cz = 0, n = 0;
        for (const a of allies) {
          if (a.alive && a !== this) { cx += a.position.x; cy += a.position.y; cz += a.position.z; n++; }
        }
        if (n > 0) {
          targetPoint = new THREE.Vector3(cx / n, cy / n, cz / n);
          targetPoint.y += 6;
        } else {
          targetPoint = new THREE.Vector3().copy(playerPos).add(new THREE.Vector3(0, 18, -70));
        }
        if (this.state === 'entering') this.state = 'combat';
        // dome recharge when undamaged
        if (!this.shieldActive && this.shieldHp <= 0) {
          this.shieldHp = Math.min(26, this.shieldHp + dt * 2.2);
          if (this.shieldHp >= 26) this.shieldActive = true;
        }
        break;
      }
      case 'lancer': {
        if (this.state === 'charging') {
          this.chargeT -= dt;
          desired.copy(tmpV).multiplyScalar(speed * 0.25); // near-hover while charging
          // telegraph line to player
          this.events?.onLaserTelegraph(this.group, playerPos);
          if (this.chargeT <= 0) {
            this.state = 'beaming';
            this.chargeT = 0.55;
            this.events?.onBeam(this.muzzleWorld(), playerPos.clone(), (cfg?.damagePerHit ?? 16) * this.difficulty);
          }
        } else if (this.state === 'beaming') {
          this.chargeT -= dt;
          desired.set(0, 0, 0);
          if (this.chargeT <= 0) {
            this.state = 'combat';
            this.attackTimer = this.rng.range(3.2, 5) / this.difficulty;
          }
        } else {
          // strafe run at 70m
          this.strafePhase += dt * 0.9;
          targetPoint = new THREE.Vector3(
            playerPos.x + Math.cos(this.strafePhase) * 70,
            playerPos.y + 8,
            playerPos.z + Math.sin(this.strafePhase) * 70,
          );
          if (this.state === 'entering' && this.position.distanceTo(targetPoint) < 22) this.state = 'combat';
        }
        break;
      }
      case 'bomber': {
        const zone = civilianZone ?? this.waypoint;
        targetPoint = new THREE.Vector3().copy(zone);
        this.zoneDistance = this.position.distanceTo(zone);
        if (this.state === 'entering') this.state = 'combat';
        // slow bombing runs when very close (handled by damage events in game)
        break;
      }
      default: {
        targetPoint = new THREE.Vector3().copy(playerPos);
        break;
      }
    }

    if (targetPoint) {
      const toTarget = new THREE.Vector3().subVectors(targetPoint, this.position);
      const d = toTarget.length();
      toTarget.normalize();
      const sp = this.kind === 'bomber' ? speed : speed * (this.state === 'entering' ? 1.5 : 1);
      desired.copy(toTarget).multiplyScalar(d < 6 ? sp * 0.25 : sp);
    }

    // Separation from allies (cheap n² over small live set)
    for (const a of allies) {
      if (!a.alive || a === this) continue;
      const dd = this.position.distanceToSquared(a.position);
      const minD = (this.radius + a.radius) * 2.2;
      if (dd < minD * minD && dd > 0.001) {
        const away = new THREE.Vector3().subVectors(this.position, a.position).normalize();
        desired.addScaledVector(away, (minD - Math.sqrt(dd)) * 2.2);
      }
    }

    // steer velocity toward desired with turn rate
    const steerK = Math.min(1, dt * turn * 2.2);
    this.velocity.lerp(desired, steerK);
    this.position.addScaledVector(this.velocity, dt);

    // altitude floor above streets
    if (this.position.y < 9) {
      this.position.y = 9;
      this.velocity.y = Math.abs(this.velocity.y) * 0.4;
    }

    // face velocity (or player when station-keeping)
    tmpQ.setFromUnitVectors(fwd, tmpV2.copy(this.velocity).lengthSq() > 0.5 ? tmpV2.normalize() : tmpV);
    this.group.quaternion.slerp(tmpQ, Math.min(1, dt * turn * 2.4));
    // banking from turn
    this.group.rotateZ(THREE.MathUtils.clamp((desired.x - this.velocity.x) * 0.01, -0.6, 0.6));

    // --- attacks
    this.attackTimer -= dt;
    const inRange = distToPlayer < 260;
    if (this.attackTimer <= 0 && inRange && this.state !== 'charging' && this.state !== 'beaming') {
      const [lo, hi] = cfg ? cfg.attackCooldown : [3, 4];
      this.attackTimer = this.rng.range(lo, hi) / Math.max(0.6, this.difficulty);
      this.tryAttack(playerPos, distToPlayer);
    }

    // lancer entering charge
    if (this.kind === 'lancer' && this.state === 'combat' && this.attackTimer < 0.9 && distToPlayer < 170) {
      this.state = 'charging';
      this.chargeT = 0.95 / Math.max(0.7, this.difficulty);
    }

    updateVisual(this.visual, dt, elapsed, {
      priority,
      shieldActive: this.shieldActive,
      charging: this.state === 'charging',
    });
  }

  private tryAttack(playerPos: THREE.Vector3, dist: number): void {
    if (!this.events || !this.cfg) return;
    const muzzle = this.muzzleWorld();
    const aim = new THREE.Vector3().subVectors(playerPos, muzzle).normalize();
    // lead the player slightly at higher difficulty
    const lead = 0.35 * this.difficulty;
    aim.lerp(this.inheritedLead(playerPos), lead).normalize();
    switch (this.kind) {
      case 'swarmer':
        if (dist < 150) {
          this.events.onShoot(muzzle, aim, this.cfg.damagePerHit, this.kind);
        }
        break;
      case 'gunship': {
        // 3-round volley with spread
        for (let i = 0; i < 3; i++) {
          const spread = new THREE.Vector3(
            this.rng.range(-0.05, 0.05), this.rng.range(-0.04, 0.04), this.rng.range(-0.05, 0.05),
          );
          this.events.onShoot(muzzle.clone(), aim.clone().add(spread).normalize(), this.cfg.damagePerHit, this.kind);
        }
        break;
      }
      case 'shieldbearer':
        if (dist < 200) this.events.onShoot(muzzle, aim, this.cfg.damagePerHit, this.kind);
        break;
      case 'bomber':
        // bombers drop payloads on the zone instead of shooting the player
        if (civilianZoneDist(this, playerPos) < 60) {
          this.events.onShoot(muzzle, new THREE.Vector3(0, -1, 0), this.cfg.damagePerHit, this.kind);
        }
        break;
      default:
        break;
    }
  }

  private inheritedLead(playerPos: THREE.Vector3): THREE.Vector3 {
    // caller (game) may refine via velocity; default aims at current pos
    return playerPos.clone().sub(this.position).normalize();
  }

  muzzleWorld(): THREE.Vector3 {
    return this.visual.muzzle.getWorldPosition(new THREE.Vector3());
  }
}

function civilianZoneDist(e: Enemy, _playerPos: THREE.Vector3): number {
  return e.zoneDistance === Infinity ? 999 : e.zoneDistance;
}

/** Pooled enemy manager: fixed-size pools per kind, zero spawn allocation. */
export class EnemyPool {
  readonly group = new THREE.Group();
  private pools = new Map<EnemyKind, Enemy[]>();
  private liveCache: Enemy[] = [];

  constructor() {
    const counts: Partial<Record<EnemyKind, number>> = {
      swarmer: 36, gunship: 10, shieldbearer: 6, lancer: 10, bomber: 8,
    };
    for (const [kind, n] of Object.entries(counts) as [EnemyKind, number][]) {
      const arr: Enemy[] = [];
      for (let i = 0; i < n; i++) {
        const e = new Enemy(kind);
        arr.push(e);
        this.group.add(e.group);
      }
      this.pools.set(kind, arr);
    }
  }

  spawn(kind: EnemyKind, at: THREE.Vector3, waypoint: THREE.Vector3, difficulty = 1, events?: EnemyEvents): Enemy | null {
    const pool = this.pools.get(kind);
    if (!pool) return null;
    for (const e of pool) {
      if (!e.alive) {
        if (events) e.setEvents(events);
        e.spawn(at, waypoint, difficulty);
        return e;
      }
    }
    return null;
  }

  /** Steal the oldest-dead slot is unnecessary — return null when exhausted
   * (spawner retries next tick). */
  live(): Enemy[] {
    this.liveCache.length = 0;
    for (const arr of this.pools.values()) {
      for (const e of arr) if (e.alive) this.liveCache.push(e);
    }
    return this.liveCache;
  }

  clear(): void {
    for (const arr of this.pools.values()) for (const e of arr) e.kill();
  }

  shieldBearerFor(near: THREE.Vector3): Enemy | null {
    let best: Enemy | null = null;
    let bestD = Infinity;
    for (const e of this.pools.get('shieldbearer') ?? []) {
      if (!e.alive || !e.shieldActive) continue;
      const d = e.position.distanceToSquared(near);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }
}
