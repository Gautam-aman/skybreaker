import * as THREE from 'three';
import { hexShieldMaterial } from '../../render/materials';

export interface LeviathanCore {
  id: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  hp: number;
  maxHp: number;
  alive: boolean;
  optional: boolean;
  radius: number;
  worldPos: THREE.Vector3;
}

export type LeviathanPhase = 1 | 2 | 3;

/**
 * LEVIATHAN — a 150 m machine titan rising from the harbor. Legs planted in
 * the bay, torso fortress, head crown with core eyes, shoulder artillery.
 * Weak points are glowing cores (3 main + 2 optional). Phases escalate:
 * 1) artillery volleys, 2) sweeping beam arms + drone factory, 3) collapse
 * mode — faster, enraged, constant spawns (finale).
 */
export class Leviathan {
  readonly group = new THREE.Group();
  cores: LeviathanCore[] = [];
  phase: LeviathanPhase = 1;
  private coreId = 1;
  private torso!: THREE.Group;
  private head!: THREE.Group;
  private armL!: THREE.Group;
  private armR!: THREE.Group;
  private time = 0;
  /** sweep beam state */
  sweepActive = false;
  sweepT = 0;
  sweepDir = new THREE.Vector3();
  shootTimer = 4;
  spawnTimer = 6;
  private mouthGlow: THREE.MeshBasicMaterial;

  constructor() {
    const dark = new THREE.MeshStandardMaterial({ color: 0x222b3a, metalness: 0.8, roughness: 0.5 });
    const dark2 = new THREE.MeshStandardMaterial({ color: 0x151c28, metalness: 0.85, roughness: 0.42 });
    const rust = new THREE.MeshStandardMaterial({ color: 0x4a3226, metalness: 0.55, roughness: 0.8 });
    this.mouthGlow = new THREE.MeshBasicMaterial({ color: 0xff6633 });

    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      parent.add(m);
      return m;
    };

    // Legs (planted in waterline rubble)
    for (const sx of [-1, 1]) {
      add(this.group, new THREE.CylinderGeometry(7, 10, 62, 10), dark2, sx * 26, 28, 6, 0, 0, sx * 0.1);
      add(this.group, new THREE.BoxGeometry(20, 9, 26), rust, sx * 30, 2, 8);
      // knee joint armor
      add(this.group, new THREE.SphereGeometry(8.5, 12, 10), dark, sx * 27, 34, 4);
    }
    // Pelvis / hips fortress
    add(this.group, new THREE.BoxGeometry(64, 20, 40), dark, 0, 62, 0);
    add(this.group, new THREE.BoxGeometry(50, 10, 30), rust, 0, 74, 2);

    // Torso
    this.torso = new THREE.Group();
    this.torso.position.set(0, 86, 0);
    this.group.add(this.torso);
    add(this.torso, new THREE.BoxGeometry(58, 44, 36), dark, 0, 12, 0);
    add(this.torso, new THREE.BoxGeometry(44, 18, 28), dark2, 0, 38, 0);
    // chest vents
    for (let i = 0; i < 5; i++) {
      add(this.torso, new THREE.BoxGeometry(5, 14, 2), new THREE.MeshBasicMaterial({ color: 0xff7733 }), -16 + i * 8, 10, 19);
    }
    // back stacks
    for (const sx of [-1, 1]) {
      add(this.torso, new THREE.CylinderGeometry(3.5, 5, 30, 10), dark2, sx * 18, 40, 14);
    }

    // Head — crowned skull-fortress with glowing eyes + jaw furnace
    this.head = new THREE.Group();
    this.head.position.set(0, 52, -6);
    this.torso.add(this.head);
    add(this.head, new THREE.BoxGeometry(30, 20, 26), dark2, 0, 4, 0);
    // crown horns
    for (let i = -2; i <= 2; i++) {
      add(this.head, new THREE.ConeGeometry(1.6, 12 - Math.abs(i) * 1.5, 6), rust, i * 6.5, 17 - Math.abs(i) * 1.2, 2, 0.35);
    }
    // eyes
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff3322 });
    add(this.head, new THREE.SphereGeometry(2.2, 12, 10), eyeMat, -7, 8, -13);
    add(this.head, new THREE.SphereGeometry(2.2, 12, 10), eyeMat, 7, 8, -13);
    // jaw furnace mouth
    const jaw = add(this.head, new THREE.BoxGeometry(20, 4, 8), dark, 0, -6, -8, 0.18);
    void jaw;
    add(this.head, new THREE.BoxGeometry(16, 2.4, 3), this.mouthGlow, 0, -4.4, -12.5);
    // chin blades
    for (const sx of [-1, 1]) add(this.head, new THREE.ConeGeometry(1.8, 9, 6), rust, sx * 9, -11, -9, Math.PI + 0.3);

    // Arms — right: artillery cannon; left: sweep-beam emitter + claw
    const buildArm = (side: 1 | -1) => {
      const arm = new THREE.Group();
      arm.position.set(side * 34, 34, 0);
      this.torso.add(arm);
      add(arm, new THREE.SphereGeometry(10, 14, 12), dark2, 0, 0, 0);
      add(arm, new THREE.CylinderGeometry(5.5, 7.5, 34, 12), dark, side * 6, -18, 0, 0, 0, side * 0.28);
      return arm;
    };
    this.armR = buildArm(1);
    add(this.armR, new THREE.CylinderGeometry(3.2, 4.2, 30, 14), rust, 10, -38, -4, Math.PI / 2 - 0.25, 0, 0.24);
    add(this.armR, new THREE.CylinderGeometry(2.2, 3, 20, 12), dark2, 12, -40, -22, Math.PI / 2 - 0.25, 0, 0.24);
    // shoulder missile pods
    for (const sx of [0, 1]) {
      add(this.armR, new THREE.BoxGeometry(9, 7, 13), dark2, 6 + sx * 3, 4, 2 + sx * 9);
    }
    this.armL = buildArm(-1);
    // sweep emitter palm
    add(this.armL, new THREE.BoxGeometry(13, 9, 13), rust, -8, -36, 0);
    add(this.armL, new THREE.CylinderGeometry(2.6, 3.4, 8, 12), new THREE.MeshBasicMaterial({ color: 0xffaa22 }), -10, -40, -4, Math.PI / 2.4);
    // claw fingers
    for (let i = 0; i < 3; i++) {
      add(this.armL, new THREE.ConeGeometry(1.4, 11, 6), dark2, -12 + i * 3.4, -46, -3, Math.PI + 0.4);
    }

    // Dorsal fin array
    for (let i = 0; i < 5; i++) {
      add(this.torso, new THREE.ConeGeometry(4, 16, 5), rust, 0, 52 - i * 2, 12 + i * 6, -0.5);
    }

    // --- Cores (weak points) ---
    const mkCore = (parent: THREE.Object3D, x: number, y: number, z: number, radius: number, hp: number, optional: boolean, color = 0xff4422) => {
      const mat = new THREE.MeshBasicMaterial({ color });
      const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 1), mat);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      // rotating cage rings
      const cage = new THREE.Mesh(
        new THREE.TorusGeometry(radius * 1.7, radius * 0.12, 8, 22),
        new THREE.MeshStandardMaterial({ color: 0x8a93a6, metalness: 0.9, roughness: 0.3 }),
      );
      cage.position.copy(mesh.position);
      parent.add(cage);
      const core: LeviathanCore = {
        id: this.coreId++, mesh, mat, hp, maxHp: hp, alive: true,
        optional, radius: radius * 1.6, worldPos: new THREE.Vector3(),
      };
      mesh.userData['cage'] = cage;
      mesh.userData['coreId'] = core.id;
      this.cores.push(core);
      return core;
    };
    // chest core (main 1)
    mkCore(this.torso, 0, 16, 20, 4.2, 220, false, 0xff5533);
    // head core (main 2)
    mkCore(this.head, 0, 12, -14, 3.2, 180, false, 0xffaa22);
    // pelvis core (main 3, phase 3)
    mkCore(this.group, 0, 64, 21, 3.8, 260, false, 0xff3355);
    // optional: shoulder pods
    mkCore(this.armR, 8, 8, 4, 2.4, 120, true, 0xffcc44);
    mkCore(this.armL, -9, -33, -2, 2.4, 120, true, 0xffcc44);

    // Hex energy shell (flavor, phase 3)
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(95, 24, 18),
      hexShieldMaterial(0xff6644),
    );
    shell.position.set(0, 80, 0);
    shell.visible = false;
    shell.name = 'lev-shell';
    this.group.add(shell);
  }

  get position(): THREE.Vector3 {
    return this.group.position;
  }

  /** World positions of live cores (updated each frame). */
  refreshCorePositions(): void {
    for (const c of this.cores) {
      c.mesh.getWorldPosition(c.worldPos);
      const cage = c.mesh.userData['cage'] as THREE.Mesh | undefined;
      if (cage) {
        cage.rotation.x += 0.01;
        cage.rotation.y += 0.013;
      }
    }
  }

  mainCoresAlive(): number {
    return this.cores.filter((c) => !c.optional && c.alive).length;
  }

  optionalCoresAlive(): number {
    return this.cores.filter((c) => c.optional && c.alive).length;
  }

  allCoresDead(): boolean {
    return this.cores.every((c) => !c.alive);
  }

  coreById(id: number): LeviathanCore | null {
    return this.cores.find((c) => c.id === id) ?? null;
  }

  /** Damage a core; returns true if destroyed. */
  damageCore(core: LeviathanCore, amount: number): boolean {
    if (!core.alive) return false;
    core.hp -= amount;
    core.mat.color.lerp(new THREE.Color(0xffffff), 0.25);
    if (core.hp <= 0) {
      core.alive = false;
      core.mesh.visible = false;
      const cage = core.mesh.userData['cage'] as THREE.Mesh | undefined;
      if (cage) cage.visible = false;
      return true;
    }
    core.mat.color.setHex(0xff5533).lerp(new THREE.Color(0xffffff), Math.max(0, 1 - core.hp / core.maxHp) * 0.5);
    return false;
  }

  update(dt: number, phase: LeviathanPhase, playerPos: THREE.Vector3): void {
    this.time += dt;
    this.phase = phase;
    const t = this.time;
    // Breathing idle + phase escalation motion
    this.torso.rotation.x = Math.sin(t * 0.22) * 0.03 + (phase === 3 ? Math.sin(t * 0.6) * 0.03 : 0);
    this.torso.position.y = 86 + Math.sin(t * 0.5) * 1.2;
    // Head tracks the player weakly (menacing)
    const local = this.group.worldToLocal(playerPos.clone());
    const yawTo = Math.atan2(local.x, -local.z);
    this.head.rotation.y += (THREE.MathUtils.clamp(yawTo, -0.5, 0.5) - this.head.rotation.y) * Math.min(1, dt * 0.8);
    this.head.rotation.x = THREE.MathUtils.clamp((playerPos.y - (this.position.y + 130)) * 0.002, -0.3, 0.35);
    // Arms sway; left arm raises for sweep in phase 2+
    this.armR.rotation.x = Math.sin(t * 0.4) * 0.08;
    const sweepRaise = phase >= 2 ? 1 : 0;
    this.armL.rotation.z += ((sweepRaise * -0.9 + Math.sin(t * 0.3) * 0.05) - this.armL.rotation.z) * Math.min(1, dt * 1.5);
    this.armL.rotation.x = Math.sin(t * 0.35 + 2) * 0.07;
    // Mouth furnace flicker
    const flick = 0.8 + Math.sin(t * 11) * 0.12 + (phase === 3 ? 0.35 : 0);
    this.mouthGlow.color.setRGB(1 * flick, 0.4 * flick, 0.2 * flick);
    // Core spin/pulse
    for (const c of this.cores) {
      if (!c.alive) continue;
      c.mesh.rotation.y += dt * 1.6;
      c.mesh.rotation.x += dt * 0.7;
      const s = 1 + Math.sin(t * 3 + c.id) * 0.08;
      c.mesh.scale.setScalar(s);
    }
    // Shell in phase 3
    const shell = this.group.getObjectByName('lev-shell');
    if (shell) {
      shell.visible = phase === 3;
      const m = (shell as THREE.Mesh).material as THREE.ShaderMaterial;
      m.uniforms['uTime']!.value = t;
    }
    this.refreshCorePositions();
  }

  /** Muzzle world positions for artillery. */
  cannonMuzzle(): THREE.Vector3 {
    return new THREE.Vector3(12, 44, -26).applyMatrix4(this.armR.matrixWorld);
  }

  sweepEmitter(): THREE.Vector3 {
    return new THREE.Vector3(-10, -40, -6).applyMatrix4(this.armL.matrixWorld);
  }
}
