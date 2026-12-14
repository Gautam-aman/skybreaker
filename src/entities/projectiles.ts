import * as THREE from 'three';
import { glowTexture } from '../render/materials';

/** Pooled projectile system: enemy bolts (dodgeable spheres), Focus
 * micro-missiles (homing), and the SKYBREAKER ultimate beam. */

export interface Bolt {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  mesh: THREE.Mesh;
  damage: number;
}

export interface Missile {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  target: THREE.Object3D | null;
  targetPos: THREE.Vector3;
  life: number;
  mesh: THREE.Group;
  speed: number;
  turnRate: number;
}

export class ProjectileSystem {
  readonly group = new THREE.Group();
  bolts: Bolt[] = [];
  missiles: Missile[] = [];
  /** ultimate beam meshes */
  beamGroup = new THREE.Group();
  beamCore: THREE.Mesh;
  beamOuter: THREE.Mesh;
  beamActive = false;
  beamTimer = 0;

  constructor() {
    const boltGeo = new THREE.SphereGeometry(0.55, 10, 8);
    for (let i = 0; i < 120; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xff5544 });
      const mesh = new THREE.Mesh(boltGeo, mat);
      mesh.visible = false;
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xff6644, transparent: true, opacity: 0.8,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      glow.scale.setScalar(3.4);
      mesh.add(glow);
      this.group.add(mesh);
      this.bolts.push({ alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, mesh, damage: 8 });
    }

    const missileBodyGeo = new THREE.CapsuleGeometry(0.16, 0.7, 4, 8);
    const missileMat = new THREE.MeshStandardMaterial({ color: 0xdfe8f2, metalness: 0.8, roughness: 0.25, emissive: 0xffb020, emissiveIntensity: 1.4 });
    for (let i = 0; i < 40; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(missileBodyGeo, missileMat);
      body.rotation.x = Math.PI / 2;
      const flame = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xffaa33, transparent: true, opacity: 0.9,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      flame.scale.setScalar(2.2);
      flame.position.z = 0.7;
      g.add(body, flame);
      g.visible = false;
      this.group.add(g);
      this.missiles.push({
        alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        target: null, targetPos: new THREE.Vector3(), life: 0, mesh: g, speed: 85, turnRate: 5.5,
      });
    }

    // Ultimate beam: layered cylinders with additive core
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 18, 1, true);
    beamGeo.translate(0, 0.5, 0);
    beamGeo.rotateX(Math.PI / 2);
    this.beamOuter = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
      color: 0x37c8ff, transparent: true, opacity: 0.28,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.beamCore = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
      color: 0xeaf7ff, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.beamGroup.add(this.beamOuter, this.beamCore);
    this.beamGroup.visible = false;
    this.group.add(this.beamGroup);
  }

  fireBolt(from: THREE.Vector3, dir: THREE.Vector3, speed: number, damage: number, color = 0xff5544): void {
    for (const b of this.bolts) {
      if (b.alive) continue;
      b.alive = true;
      b.life = 4;
      b.pos.copy(from);
      b.vel.copy(dir).normalize().multiplyScalar(speed);
      b.damage = damage;
      b.mesh.visible = true;
      b.mesh.position.copy(from);
      (b.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
      const glow = b.mesh.children[0] as THREE.Sprite | undefined;
      if (glow) (glow.material as THREE.SpriteMaterial).color.setHex(color);
      return;
    }
  }

  fireMissile(from: THREE.Vector3, dir: THREE.Vector3, target: THREE.Object3D | null, targetPos: THREE.Vector3): void {
    for (const m of this.missiles) {
      if (m.alive) continue;
      m.alive = true;
      m.life = 6;
      m.target = target;
      m.targetPos.copy(targetPos);
      m.pos.copy(from);
      m.vel.copy(dir).normalize().multiplyScalar(38);
      m.mesh.visible = true;
      m.mesh.position.copy(from);
      m.mesh.lookAt(from.clone().add(dir));
      return;
    }
  }

  startBeam(from: THREE.Vector3, dir: THREE.Vector3, length: number, duration = 3): void {
    this.beamActive = true;
    this.beamTimer = duration;
    this.beamGroup.visible = true;
    this.beamGroup.position.copy(from);
    this.beamGroup.lookAt(from.clone().add(dir));
    this.beamCore.scale.set(0.55, 0.55, length);
    this.beamOuter.scale.set(1.7, 1.7, length);
  }

  stopBeam(): void {
    this.beamActive = false;
    this.beamGroup.visible = false;
  }

  /** Update; calls onBoltHitPlayer(pos) / onMissileHit(targetIdPos) via callbacks. */
  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerRadius: number,
    onBoltHitsPlayer: (pos: THREE.Vector3, damage: number) => void,
    onMissileHit: (pos: THREE.Vector3) => void,
    onTrail: (pos: THREE.Vector3, dir: THREE.Vector3) => void,
    enemyPositions: (id: number) => THREE.Vector3 | null,
    missileTargetId: (m: Missile) => number,
  ): void {
    for (const b of this.bolts) {
      if (!b.alive) continue;
      b.life -= dt;
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);
      if (b.pos.distanceToSquared(playerPos) <= (playerRadius + 0.7) ** 2) {
        onBoltHitsPlayer(b.pos.clone(), b.damage);
        b.alive = false;
        b.mesh.visible = false;
        continue;
      }
      if (b.life <= 0 || b.pos.y < -2 || b.pos.y > 400) {
        b.alive = false;
        b.mesh.visible = false;
      }
    }

    for (const m of this.missiles) {
      if (!m.alive) continue;
      m.life -= dt;
      let aimPos: THREE.Vector3 | null = null;
      if (m.target) {
        const id = missileTargetId(m);
        aimPos = enemyPositions(id) ?? m.target.getWorldPosition(new THREE.Vector3());
      } else {
        aimPos = m.targetPos;
      }
      if (aimPos) {
        const desired = new THREE.Vector3().subVectors(aimPos, m.pos);
        const dist = desired.length();
        desired.normalize().multiplyScalar(m.speed);
        m.vel.lerp(desired, Math.min(1, dt * m.turnRate));
        if (dist < 3.2) {
          onMissileHit(aimPos.clone());
          m.alive = false;
          m.mesh.visible = false;
          continue;
        }
      }
      m.pos.addScaledVector(m.vel, dt);
      m.mesh.position.copy(m.pos);
      if (m.vel.lengthSq() > 0.01) m.mesh.lookAt(m.pos.clone().add(m.vel));
      onTrail(m.pos.clone(), m.vel.clone().normalize());
      if (m.life <= 0) {
        m.alive = false;
        m.mesh.visible = false;
      }
    }

    if (this.beamActive) {
      this.beamTimer -= dt;
      const flicker = 0.85 + Math.random() * 0.3;
      this.beamCore.scale.x = this.beamCore.scale.y = 0.55 * flicker;
      this.beamOuter.scale.x = this.beamOuter.scale.y = 1.7 * flicker;
      if (this.beamTimer <= 0) this.stopBeam();
    }
  }
}

export function beamEndpoint(from: THREE.Vector3, dir: THREE.Vector3, length: number): THREE.Vector3 {
  return from.clone().addScaledVector(dir, length);
}
