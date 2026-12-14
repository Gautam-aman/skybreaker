import * as THREE from 'three';

export interface PlayerConfig {
  skin: number;
  rollSpeed: number;
  boostSpeed: number;
  cruiseSpeed: number;
  invertY: boolean;
  sensitivity: number;
}

export const SKINS = [
  { body: 0x2a3444, accent: 0x22d3ee, glow: 0x67e8f9, name: 'VANTA Prime' },
  { body: 0x3a2b18, accent: 0xf59e0b, glow: 0xfbbf24, name: 'Ember' },
  { body: 0x1d2b3a, accent: 0x34d399, glow: 0x6ee7b7, name: 'Verdant' },
  { body: 0x33182e, accent: 0xe879f9, glow: 0xf0abfc, name: 'Ultraviolet' },
  { body: 0x3d3d46, accent: 0xf8fafc, glow: 0xffffff, name: 'Ghost' },
] as const;

export const TRACER_COLORS = [0x67e8f9, 0xfbbf24, 0xf472b6, 0x4ade80, 0xb8a5ff, 0xffffff] as const;

export class Player {
  readonly group = new THREE.Group();
  readonly velocity = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, -1);
  yaw = 0;
  pitch = 0;
  roll = 0;
  speed = 0;
  energy = 1; // boost + dodge
  boosting = false;
  shield = 100;
  shieldMax = 100;
  hull = 100;
  hullMax = 100;
  iframes = 0;
  rollTimer = 0;
  rollDir = 1;
  dead = false;
  fireCooldown = 0;
  private shieldRegenDelay = 0;
  private engineGlow: THREE.MeshBasicMaterial[] = [];
  private thrusterCore: THREE.Mesh;
  private accentMat: THREE.MeshStandardMaterial;
  private bodyMat: THREE.MeshStandardMaterial;
  private wingTipL: THREE.Mesh;
  private wingTipR: THREE.Mesh;
  private visor: THREE.Mesh;
  private cfg: PlayerConfig;
  private wingtipMats: THREE.MeshBasicMaterial[] = [];
  /** shield bubble shown on hit */
  shieldBubble: THREE.Mesh;
  private shieldBubbleMat: THREE.MeshBasicMaterial;

  constructor(cfg: PlayerConfig) {
    this.cfg = cfg;
    const skin = SKINS[cfg.skin % SKINS.length]!;
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: skin.body,
      metalness: 0.85,
      roughness: 0.28,
      envMapIntensity: 1.4,
    });
    this.accentMat = new THREE.MeshStandardMaterial({
      color: 0x11161f,
      emissive: skin.accent,
      emissiveIntensity: 2.2,
      metalness: 0.4,
      roughness: 0.3,
    });

    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      this.group.add(m);
      return m;
    };

    // Torso — sleek tapered armor (original design, built from primitives)
    add(new THREE.CapsuleGeometry(0.42, 1.15, 6, 14), this.bodyMat, 0, 0, 0.1, Math.PI / 2 - 0.18);
    // Chest plate
    add(new THREE.BoxGeometry(0.86, 0.2, 1.05), this.bodyMat, 0, 0.28, -0.35, -0.19);
    // Abdomen + pelvis
    add(new THREE.CapsuleGeometry(0.34, 0.55, 6, 12), this.bodyMat, 0, -0.05, 0.85, Math.PI / 2 - 0.1);
    // Head with visor (no face likeness — helmet only)
    const head = add(new THREE.SphereGeometry(0.3, 18, 14), this.bodyMat, 0, 0.42, -1.25);
    head.scale.set(0.9, 1.05, 1.15);
    this.visor = add(new THREE.SphereGeometry(0.265, 18, 12, -0.9, 1.8, 0.9, 1.1), this.accentMat, 0, 0.44, -1.33);
    void this.visor;
    // Crest fin
    add(new THREE.BoxGeometry(0.06, 0.3, 0.85), this.bodyMat, 0, 0.72, -1.05, -0.25);
    // Shoulders
    add(new THREE.SphereGeometry(0.34, 14, 10), this.bodyMat, -0.72, 0.22, -0.55);
    add(new THREE.SphereGeometry(0.34, 14, 10), this.bodyMat, 0.72, 0.22, -0.55);
    // Arms angled back (flight pose)
    const armGeo = new THREE.CapsuleGeometry(0.14, 0.85, 5, 10);
    add(armGeo, this.bodyMat, -0.95, 0.05, 0.05, Math.PI / 2 - 0.35, 0, 0.25);
    add(armGeo, this.bodyMat, 0.95, 0.05, 0.05, Math.PI / 2 - 0.35, 0, -0.25);
    // Gauntlet blasters
    const tipMat = () => {
      const m = new THREE.MeshBasicMaterial({ color: skin.glow });
      this.wingtipMats.push(m);
      return m;
    };
    this.wingTipL = add(new THREE.CylinderGeometry(0.07, 0.11, 0.5, 10), this.bodyMat, -1.08, -0.02, 0.62, Math.PI / 2, 0, 0.22);
    this.wingTipR = add(new THREE.CylinderGeometry(0.07, 0.11, 0.5, 10), this.bodyMat, 1.08, -0.02, 0.62, Math.PI / 2, 0, -0.22);
    void this.wingTipL; void this.wingTipR;
    add(new THREE.SphereGeometry(0.08, 10, 8), tipMat(), -1.14, -0.08, 0.9);
    add(new THREE.SphereGeometry(0.08, 10, 8), tipMat(), 1.14, -0.08, 0.9);
    // Legs trailing with thruster boots
    const legGeo = new THREE.CapsuleGeometry(0.17, 0.95, 5, 10);
    add(legGeo, this.bodyMat, -0.3, -0.12, 1.45, Math.PI / 2 - 0.12, 0, 0.07);
    add(legGeo, this.bodyMat, 0.3, -0.12, 1.45, Math.PI / 2 - 0.12, 0, -0.07);
    // Wing blades from backpack
    const wingGeo = new THREE.BoxGeometry(2.3, 0.07, 0.85);
    const wingL = add(wingGeo, this.bodyMat, -1.35, 0.3, 0.55, 0, 0.35, 0.12);
    const wingR = add(wingGeo, this.bodyMat, 1.35, 0.3, 0.55, 0, -0.35, -0.12);
    wingL.scale.x = 1; wingR.scale.x = 1;
    // Backpack thruster cones
    const coneGeo = new THREE.CylinderGeometry(0.1, 0.24, 0.55, 12);
    const thrL = new THREE.MeshBasicMaterial({ color: skin.glow });
    const thrR = new THREE.MeshBasicMaterial({ color: skin.glow });
    this.engineGlow.push(thrL, thrR);
    add(coneGeo, thrL, -0.3, 0.32, 0.85, Math.PI / 2);
    add(coneGeo, thrR, 0.3, 0.32, 0.85, Math.PI / 2);
    this.thrusterCore = add(new THREE.SphereGeometry(0.16, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffffff }), 0, 0.38, 0.75);

    // Emissive trim lines (chest stripe + shoulder accents)
    add(new THREE.BoxGeometry(0.5, 0.06, 0.06), this.accentMat, 0, 0.42, -0.82, -0.19);
    add(new THREE.BoxGeometry(0.34, 0.05, 0.05), this.accentMat, -0.72, 0.4, -0.6, 0, 0, 0.2);
    add(new THREE.BoxGeometry(0.34, 0.05, 0.05), this.accentMat, 0.72, 0.4, -0.6, 0, 0, -0.2);

    // Shield bubble (fades in on hit)
    this.shieldBubbleMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shieldBubble = new THREE.Mesh(new THREE.SphereGeometry(2.1, 20, 14), this.shieldBubbleMat);
    this.shieldBubble.scale.set(1, 0.8, 1.5);
    this.group.add(this.shieldBubble);
  }

  setSkin(index: number): void {
    const skin = SKINS[index % SKINS.length]!;
    this.cfg = { ...this.cfg, skin: index };
    this.bodyMat.color.setHex(skin.body);
    this.accentMat.emissive.setHex(skin.accent);
    for (const m of this.engineGlow) m.color.setHex(skin.glow);
    for (const m of this.wingtipMats) m.color.setHex(skin.glow);
  }

  setConfig(cfg: Partial<PlayerConfig>): void {
    Object.assign(this.cfg, cfg);
    if (cfg.skin !== undefined) this.setSkin(cfg.skin);
  }

  get position(): THREE.Vector3 {
    return this.group.position;
  }

  reset(pos: THREE.Vector3, yaw: number): void {
    this.group.position.copy(pos);
    this.yaw = yaw;
    this.pitch = 0;
    this.roll = 0;
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.energy = 1;
    this.shield = this.shieldMax;
    this.hull = this.hullMax;
    this.iframes = 0;
    this.dead = false;
    this.fireCooldown = 0;
    this.group.visible = true;
    this.syncTransform(0);
  }

  dodge(dir = 1): boolean {
    if (this.energy < 0.22 || this.rollTimer > 0) return false;
    this.energy -= 0.22;
    this.rollTimer = 0.55;
    this.rollDir = dir;
    this.iframes = Math.max(this.iframes, 0.45);
    return true;
  }

  /** Apply damage; returns true if hull destroyed. I-frames absorb all. */
  damage(amount: number): boolean {
    if (this.dead || this.iframes > 0) return false;
    this.shieldBubbleMat.opacity = 0.7;
    this.shieldRegenDelay = 3.2;
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, amount);
      this.shield -= absorbed;
      amount -= absorbed;
    }
    if (amount > 0) this.hull -= amount;
    if (this.hull <= 0) {
      this.hull = 0;
      this.dead = true;
      return true;
    }
    return false;
  }

  healHull(amount: number): void {
    this.hull = Math.min(this.hullMax, this.hull + amount);
  }

  update(dt: number, input: {
    steerX: number; steerY: number; thrust: number; strafe: number;
    rise: boolean; fall: boolean; boost: boolean;
  }, worldBounds: { minY: number; maxY: number; radius: number }): void {
    if (this.dead) return;
    const cfg = this.cfg;
    const sens = cfg.sensitivity;

    // Steering: yaw/pitch from mouse, auto-level pitch toward horizon.
    this.yaw -= input.steerX * 0.0021 * sens;
    const pitchInput = input.steerY * 0.0019 * sens * (cfg.invertY ? -1 : 1);
    this.pitch = THREE.MathUtils.clamp(this.pitch + pitchInput, -1.15, 1.15);
    this.pitch += (0 - this.pitch) * Math.min(1, dt * 0.55);
    // Banking roll from yaw rate + steering
    const targetRoll = THREE.MathUtils.clamp(-input.steerX * 0.012, -0.9, 0.9);
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * 6);

    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.yaw, this.roll, 'YXZ'));
    this.forward.set(0, 0, -1).applyQuaternion(q);

    // Speed: thrust key + boost (energy-limited)
    this.boosting = input.boost && this.energy > 0.02 && input.thrust > 0;
    let targetSpeed = cfg.cruiseSpeed + input.thrust * 7;
    if (this.boosting) {
      targetSpeed = cfg.boostSpeed;
      this.energy = Math.max(0, this.energy - dt * 0.34);
    } else {
      this.energy = Math.min(1, this.energy + dt * 0.16);
    }
    targetSpeed = Math.max(6, targetSpeed);
    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * (this.boosting ? 2.4 : 1.6));

    const desired = new THREE.Vector3().copy(this.forward).multiplyScalar(this.speed);
    // Strafe + vertical thrust in local space
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    desired.addScaledVector(right, input.strafe * 9);
    if (input.rise) desired.addScaledVector(up, 11);
    if (input.fall) desired.addScaledVector(up, -11);
    this.velocity.lerp(desired, Math.min(1, dt * 3.2));

    // Dodge roll: fast lateral burst + spin
    if (this.rollTimer > 0) {
      this.rollTimer -= dt;
      const burst = Math.sin((0.55 - this.rollTimer) / 0.55 * Math.PI);
      this.velocity.addScaledVector(right, this.rollDir * burst * 46 * dt * 6);
      this.group.rotation.z += this.rollDir * dt * 11;
    }

    this.group.position.addScaledVector(this.velocity, dt);

    // World bounds: soft cylinder + ceiling/floor
    this.group.position.y = THREE.MathUtils.clamp(this.group.position.y, worldBounds.minY, worldBounds.maxY);
    const p = this.group.position;
    const radSq = p.x * p.x + p.z * p.z;
    if (radSq > worldBounds.radius ** 2) {
      const s = worldBounds.radius / Math.sqrt(radSq);
      p.x *= s; p.z *= s;
    }

    // Shield regen after delay
    if (this.shieldRegenDelay > 0) this.shieldRegenDelay -= dt;
    else if (this.shield < this.shieldMax) this.shield = Math.min(this.shieldMax, this.shield + dt * 14);

    if (this.iframes > 0) this.iframes -= dt;
    if (this.fireCooldown > 0) this.fireCooldown -= dt;
    this.shieldBubbleMat.opacity = Math.max(0, this.shieldBubbleMat.opacity - dt * 1.6);

    // Engine glow intensity tracks speed
    const glow = 0.55 + (this.speed / cfg.boostSpeed) * 0.9 + (this.boosting ? 0.5 : 0);
    for (const m of this.engineGlow) {
      m.color.setScalar(0).offsetHSL(0, 0, 0); // reset (kept simple below)
      m.color.setHex(SKINS[this.cfg.skin % SKINS.length]!.glow).multiplyScalar(glow);
    }
    (this.thrusterCore.material as THREE.MeshBasicMaterial).color.setScalar(0.7 + glow * 0.4);

    this.syncTransform(dt);
  }

  syncTransform(_dt: number): void {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.yaw, this.roll, 'YXZ'));
    if (this.rollTimer <= 0) this.group.quaternion.copy(q);
    else this.group.quaternion.copy(q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.rollDir * (0.55 - this.rollTimer) * 10));
  }
}
