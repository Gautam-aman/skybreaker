import * as THREE from 'three';
import { glowTexture, smokeTexture } from '../render/materials';
import { RNG } from '../core/rng';

/** GPU-leaning pooled VFX: explosions (flash + fireball + shockwave ring +
 * smoke + spark burst), tracers, expanding debris chunks, engine trail
 * ribbons. Everything pooled; zero per-frame allocation in steady state. */

interface SparkParticle {
  alive: boolean;
  life: number;
  maxLife: number;
  vel: THREE.Vector3;
  pos: THREE.Vector3;
  size: number;
}

interface DebrisChunk {
  alive: boolean;
  life: number;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
}

interface Tracer {
  alive: boolean;
  life: number;
  maxLife: number;
  mesh: THREE.Mesh;
  from: THREE.Vector3;
  to: THREE.Vector3;
}

interface ExplosionPoolItem {
  alive: boolean;
  life: number;
  maxLife: number;
  group: THREE.Group;
  flash: THREE.Sprite;
  fireball: THREE.Sprite;
  ring: THREE.Mesh;
  light: THREE.PointLight;
  scale: number;
}

const UP = new THREE.Vector3(0, 1, 0);

export class VFXSystem {
  readonly group = new THREE.Group();
  private sparks: SparkParticle[] = [];
  private sparkPoints: THREE.Points;
  private sparkPosAttr: THREE.BufferAttribute;
  private debris: DebrisChunk[] = [];
  private tracers: Tracer[] = [];
  private explosions: ExplosionPoolItem[] = [];
  private smokePuffs: { sprite: THREE.Sprite; life: number; maxLife: number; vel: THREE.Vector3; grow: number }[] = [];
  private smokeMat: THREE.SpriteMaterial;
  private trailMeshes: { mesh: THREE.Mesh; life: number; maxLife: number }[] = [];
  private trailMat: THREE.MeshBasicMaterial;
  private rng = new RNG(1234);
  private budget = 1;

  constructor(maxSparks = 1600) {
    // --- sparks (single Points cloud)
    const pos = new Float32Array(maxSparks * 3);
    const col = new Float32Array(maxSparks * 3);
    for (let i = 0; i < maxSparks; i++) {
      pos[i * 3 + 1] = -9999;
      this.sparks.push({
        alive: false, life: 0, maxLife: 1,
        vel: new THREE.Vector3(), pos: new THREE.Vector3(0, -9999, 0), size: 1,
      });
    }
    const geo = new THREE.BufferGeometry();
    this.sparkPosAttr = new THREE.BufferAttribute(pos, 3);
    geo.setAttribute('position', this.sparkPosAttr);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.55,
      map: glowTexture(),
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.sparkPoints = new THREE.Points(geo, mat);
    this.sparkPoints.frustumCulled = false;
    this.group.add(this.sparkPoints);

    // --- debris chunks (shared geo/mat)
    const debrisGeo = new THREE.TetrahedronGeometry(0.5);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x39465c, metalness: 0.7, roughness: 0.45, emissive: 0xff5a1a, emissiveIntensity: 0.25,
    });
    for (let i = 0; i < 90; i++) {
      const mesh = new THREE.Mesh(debrisGeo, debrisMat);
      mesh.visible = false;
      this.group.add(mesh);
      this.debris.push({ alive: false, life: 0, mesh, vel: new THREE.Vector3(), angVel: new THREE.Vector3() });
    }

    // --- tracers (stretched glowing cylinders)
    const tracerGeo = new THREE.CylinderGeometry(0.09, 0.09, 1, 6, 1, true);
    tracerGeo.translate(0, 0.5, 0);
    for (let i = 0; i < 48; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x67e8f9, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(tracerGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.tracers.push({ alive: false, life: 0, maxLife: 0.09, mesh, from: new THREE.Vector3(), to: new THREE.Vector3() });
    }

    // --- explosions pool
    const ringGeo = new THREE.RingGeometry(0.82, 1, 28);
    for (let i = 0; i < 10; i++) {
      const group = new THREE.Group();
      const flash = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xffffff, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      const fireball = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xff8a33, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      const smoke = new THREE.Sprite(new THREE.SpriteMaterial({
        map: smokeTexture(), color: 0x666e7d, transparent: true, opacity: 0, depthWrite: false,
      }));
      smoke.name = 'exp-smoke';
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
        color: 0xffcc88, transparent: true, opacity: 0, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      const light = new THREE.PointLight(0xff8844, 0, 90, 1.7);
      group.add(flash, fireball, smoke, ring, light);
      group.visible = false;
      this.group.add(group);
      this.explosions.push({ alive: false, life: 0, maxLife: 0.7, group, flash, fireball, ring, light, scale: 1 });
    }

    this.smokeMat = new THREE.SpriteMaterial({
      map: smokeTexture(), color: 0x7d8798, transparent: true, opacity: 0.5, depthWrite: false,
    });
    for (let i = 0; i < 40; i++) {
      const s = new THREE.Sprite(this.smokeMat.clone());
      s.visible = false;
      this.group.add(s);
      this.smokePuffs.push({ sprite: s, life: 0, maxLife: 1, vel: new THREE.Vector3(), grow: 4 });
    }

    this.trailMat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const trailGeo = new THREE.CylinderGeometry(0.22, 0.5, 1, 8, 1, true);
    trailGeo.translate(0, 0.5, 0);
    for (let i = 0; i < 32; i++) {
      const mesh = new THREE.Mesh(trailGeo, this.trailMat.clone());
      mesh.visible = false;
      this.group.add(mesh);
      this.trailMeshes.push({ mesh, life: 0, maxLife: 0.4 });
    }
  }

  setBudget(multiplier: number): void {
    this.budget = multiplier;
  }

  private nextSpark(): SparkParticle | null {
    for (const s of this.sparks) if (!s.alive) return s;
    return null;
  }

  burstSparks(at: THREE.Vector3, count: number, color: THREE.Color, speed = 16, life = 0.5): void {
    const n = Math.max(1, Math.floor(count * this.budget));
    const colAttr = this.sparkPoints.geometry.getAttribute('color') as THREE.BufferAttribute;
    for (let k = 0; k < n; k++) {
      const s = this.nextSpark();
      if (!s) return;
      const idx = this.sparks.indexOf(s);
      s.alive = true;
      s.life = s.maxLife = life * this.rng.range(0.6, 1.3);
      s.pos.copy(at);
      s.vel.set(this.rng.range(-1, 1), this.rng.range(-1, 1), this.rng.range(-1, 1))
        .normalize().multiplyScalar(speed * this.rng.range(0.4, 1.3));
      colAttr.setXYZ(idx, color.r, color.g, color.b);
    }
    colAttr.needsUpdate = true;
  }

  spawnDebris(at: THREE.Vector3, count: number, speed = 14): void {
    const n = Math.max(1, Math.floor(count * this.budget));
    let spawned = 0;
    for (const d of this.debris) {
      if (spawned >= n) break;
      if (d.alive) continue;
      d.alive = true;
      d.life = this.rng.range(0.8, 1.8);
      d.mesh.visible = true;
      d.mesh.position.copy(at);
      d.mesh.scale.setScalar(this.rng.range(0.5, 1.6));
      d.mesh.rotation.set(this.rng.range(0, 3), this.rng.range(0, 3), this.rng.range(0, 3));
      d.vel.set(this.rng.range(-1, 1), this.rng.range(-0.4, 1.2), this.rng.range(-1, 1))
        .normalize().multiplyScalar(speed * this.rng.range(0.4, 1.2));
      d.angVel.set(this.rng.range(-6, 6), this.rng.range(-6, 6), this.rng.range(-6, 6));
      spawned++;
    }
  }

  spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color: number): void {
    for (const t of this.tracers) {
      if (t.alive) continue;
      t.alive = true;
      t.life = t.maxLife = 0.09;
      t.from.copy(from);
      t.to.copy(to);
      t.mesh.visible = true;
      t.mesh.position.copy(from);
      const dir = new THREE.Vector3().subVectors(to, from);
      const len = dir.length();
      t.mesh.scale.set(1, len, 1);
      t.mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
      (t.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
      (t.mesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
      return;
    }
  }

  spawnTrail(pos: THREE.Vector3, dir: THREE.Vector3, color: number, scale = 1): void {
    for (const t of this.trailMeshes) {
      if (t.life > 0) continue;
      t.life = t.maxLife = 0.35;
      t.mesh.visible = true;
      t.mesh.position.copy(pos);
      t.mesh.scale.set(scale, 3.2, scale);
      t.mesh.quaternion.setFromUnitVectors(UP, dir.clone().multiplyScalar(-1));
      (t.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
      (t.mesh.material as THREE.MeshBasicMaterial).opacity = 0.55;
      return;
    }
  }

  explode(at: THREE.Vector3, scale = 1, big = false): void {
    let item: ExplosionPoolItem | null = null;
    for (const e of this.explosions) if (!e.alive) { item = e; break; }
    if (!item) item = this.explosions.reduce((a, b) => (a.life > b.life ? a : b));
    item.alive = true;
    item.life = item.maxLife = big ? 0.95 : 0.65;
    item.scale = scale;
    item.group.visible = true;
    item.group.position.copy(at);
    item.light.intensity = (big ? 9000 : 3500) * scale;
    item.light.position.set(0, 0, 0);
    this.burstSparks(at, big ? 46 : 22, new THREE.Color(0xffab4d), 22 * scale, 0.7);
    this.spawnDebris(at, big ? 16 : 8, 15 * scale);
    // lingering smoke
    for (let i = 0; i < 3; i++) {
      this.spawnSmoke(
        new THREE.Vector3(at.x + this.rng.range(-2, 2), at.y + this.rng.range(0, 3), at.z + this.rng.range(-2, 2)),
        this.rng.range(0.8, 1.6), 3 * scale,
      );
    }
  }

  spawnSmoke(at: THREE.Vector3, life = 1.2, size = 4): void {
    for (const p of this.smokePuffs) {
      if (p.life > 0) continue;
      p.life = p.maxLife = life * this.rng.range(0.8, 1.4);
      p.sprite.visible = true;
      p.sprite.position.copy(at);
      p.sprite.scale.setScalar(size);
      p.grow = size * 1.6;
      p.vel.set(this.rng.range(-1, 1), this.rng.range(1.5, 3.5), this.rng.range(-1, 1));
      (p.sprite.material as THREE.SpriteMaterial).opacity = 0.45;
      return;
    }
  }

  muzzleFlash(at: THREE.Vector3, color: number): void {
    this.burstSparks(at, 3, new THREE.Color(color), 6, 0.12);
  }

  update(dt: number): void {
    // sparks
    const posAttr = this.sparkPosAttr;
    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i]!;
      if (!s.alive) {
        posAttr.setY(i, -9999);
        continue;
      }
      s.life -= dt;
      if (s.life <= 0) {
        s.alive = false;
        posAttr.setY(i, -9999);
        continue;
      }
      s.vel.multiplyScalar(Math.max(0, 1 - dt * 2.2));
      s.vel.y -= dt * 6;
      s.pos.addScaledVector(s.vel, dt);
      posAttr.setXYZ(i, s.pos.x, s.pos.y, s.pos.z);
    }
    posAttr.needsUpdate = true;

    // debris
    for (const d of this.debris) {
      if (!d.alive) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.alive = false;
        d.mesh.visible = false;
        continue;
      }
      d.vel.y -= dt * 22;
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mesh.rotation.x += d.angVel.x * dt;
      d.mesh.rotation.y += d.angVel.y * dt;
      d.mesh.rotation.z += d.angVel.z * dt;
      const fade = Math.min(1, d.life / 0.4);
      d.mesh.scale.setScalar(Math.max(0.05, fade));
    }

    // tracers
    for (const t of this.tracers) {
      if (!t.alive) continue;
      t.life -= dt;
      const m = t.mesh.material as THREE.MeshBasicMaterial;
      m.opacity = Math.max(0, (t.life / t.maxLife) * 0.95);
      if (t.life <= 0) {
        t.alive = false;
        t.mesh.visible = false;
      }
    }

    // trails
    for (const t of this.trailMeshes) {
      if (t.life <= 0) continue;
      t.life -= dt;
      const m = t.mesh.material as THREE.MeshBasicMaterial;
      m.opacity = Math.max(0, (t.life / t.maxLife) * 0.55);
      if (t.life <= 0) t.mesh.visible = false;
    }

    // explosions
    for (const e of this.explosions) {
      if (!e.alive) continue;
      e.life -= dt;
      const t = 1 - Math.max(0, e.life / e.maxLife); // 0..1
      const at = e.group.position;
      void at;
      (e.flash.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - t * 3.2);
      e.flash.scale.setScalar((6 + t * 22) * e.scale);
      (e.fireball.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - t * 1.6) * 0.9;
      e.fireball.scale.setScalar((5 + t * 16) * e.scale);
      const smoke = e.group.getObjectByName('exp-smoke') as THREE.Sprite | undefined;
      if (smoke) {
        (smoke.material as THREE.SpriteMaterial).opacity = Math.max(0, (t - 0.25) * 0.9);
        smoke.scale.setScalar((10 + t * 26) * e.scale);
        smoke.position.y = t * 7;
      }
      e.ring.scale.setScalar((1 + t * 26) * e.scale);
      (e.ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - t * 1.5) * 0.85;
      e.light.intensity = Math.max(0, e.light.intensity - dt * 14000 * e.scale);
      if (e.life <= 0) {
        e.alive = false;
        e.group.visible = false;
      }
    }

    // smoke puffs
    for (const p of this.smokePuffs) {
      if (p.life <= 0) continue;
      p.life -= dt;
      const m = p.sprite.material as THREE.SpriteMaterial;
      m.opacity = Math.max(0, (p.life / p.maxLife) * 0.45);
      p.sprite.position.addScaledVector(p.vel, dt);
      p.sprite.scale.setScalar(Math.min(40, p.sprite.scale.x + p.grow * dt));
      if (p.life <= 0) p.sprite.visible = false;
    }
  }
}
