import * as THREE from 'three';

/** The Sovereign — masked duelist in black aurum flight armor. Fast,
 * aggressive, teleports between blink strikes, fires fan volleys and a
 * lunge beam. Original design: swept obsidian wings, horned helm crest,
 * gold circuit tracery. */
export class Sovereign {
  readonly group = new THREE.Group();
  readonly velocity = new THREE.Vector3();
  hp = 900;
  maxHp = 900;
  alive = false;
  core!: THREE.Mesh;
  coreMat!: THREE.MeshBasicMaterial;
  private wingL!: THREE.Mesh;
  private wingR!: THREE.Mesh;
  private armBladeL!: THREE.Mesh;
  private phaseT = 0;
  state: 'duel' | 'blink' | 'lunge' | 'stagger' = 'duel';
  private stateT = 0;
  private strafeDir = 1;
  private rngState = 12345;

  constructor() {
    const black = new THREE.MeshStandardMaterial({ color: 0x12100e, metalness: 0.9, roughness: 0.24, envMapIntensity: 1.6 });
    const aurum = new THREE.MeshStandardMaterial({ color: 0x1a1408, emissive: 0xd4a017, emissiveIntensity: 1.6, metalness: 0.7, roughness: 0.35 });
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      this.group.add(m);
      return m;
    };
    // torso
    add(new THREE.CapsuleGeometry(0.46, 1.25, 6, 14), black, 0, 0, 0.1, Math.PI / 2 - 0.16);
    add(new THREE.BoxGeometry(0.95, 0.22, 1.1), black, 0, 0.3, -0.4, -0.2);
    // helm with twin horns + slit visor (masked, no face)
    add(new THREE.SphereGeometry(0.32, 18, 14), black, 0, 0.45, -1.3).scale.set(0.92, 1.05, 1.15);
    add(new THREE.BoxGeometry(0.34, 0.07, 0.06), aurum, 0, 0.46, -1.56);
    add(new THREE.ConeGeometry(0.09, 0.7, 6), black, -0.24, 0.78, -1.28, -0.5, 0, 0.5);
    add(new THREE.ConeGeometry(0.09, 0.7, 6), black, 0.24, 0.78, -1.28, -0.5, 0, -0.5);
    // gold tracery chest lines
    add(new THREE.BoxGeometry(0.2, 0.05, 0.05), aurum, 0, 0.34, -0.88, -0.2);
    add(new THREE.BoxGeometry(0.06, 0.5, 0.05), aurum, 0, 0.1, -0.72, -0.2);
    // shoulders + arms (one blade arm)
    add(new THREE.SphereGeometry(0.36, 14, 10), black, -0.76, 0.24, -0.55);
    add(new THREE.SphereGeometry(0.36, 14, 10), black, 0.76, 0.24, -0.55);
    add(new THREE.CapsuleGeometry(0.15, 0.9, 5, 10), black, -0.98, 0.05, 0.05, Math.PI / 2 - 0.3, 0, 0.25);
    this.armBladeL = add(new THREE.BoxGeometry(0.08, 0.3, 2.1), aurum, 1.12, -0.05, 0.35, Math.PI / 2 - 0.15, 0, -0.2);
    void this.armBladeL;
    // legs
    add(new THREE.CapsuleGeometry(0.18, 1.0, 5, 10), black, -0.32, -0.12, 1.5, Math.PI / 2 - 0.12, 0, 0.07);
    add(new THREE.CapsuleGeometry(0.18, 1.0, 5, 10), black, 0.32, -0.12, 1.5, Math.PI / 2 - 0.12, 0, -0.07);
    // obsidian swept wings (larger, jagged)
    const wingGeo = new THREE.BoxGeometry(3.1, 0.07, 1.0);
    this.wingL = add(wingGeo, black, -1.8, 0.34, 0.6, 0, 0.42, 0.14);
    this.wingR = add(wingGeo, black, 1.8, 0.34, 0.6, 0, -0.42, -0.14);
    add(new THREE.BoxGeometry(1.7, 0.06, 0.6), black, -2.9, 0.18, 1.25, 0, 0.7, 0.3);
    add(new THREE.BoxGeometry(1.7, 0.06, 0.6), black, 2.9, 0.18, 1.25, 0, -0.7, -0.3);
    // wing-edge aurum light strips
    add(new THREE.BoxGeometry(2.2, 0.05, 0.1), aurum, -1.9, 0.4, 0.18, 0, 0.42, 0.14);
    add(new THREE.BoxGeometry(2.2, 0.05, 0.1), aurum, 1.9, 0.4, 0.18, 0, -0.42, -0.14);
    // backpack reactor diamond (original: gold lattice over black core — not a reactor look-alike)
    this.coreMat = new THREE.MeshBasicMaterial({ color: 0xffcc33 });
    this.core = add(new THREE.OctahedronGeometry(0.34), this.coreMat, 0, 0.42, 0.72);
    add(new THREE.TorusGeometry(0.5, 0.07, 8, 18), aurum, 0, 0.42, 0.72);
    // thruster cones
    const thr = new THREE.MeshBasicMaterial({ color: 0xffb020 });
    add(new THREE.CylinderGeometry(0.09, 0.22, 0.5, 10), thr, -0.28, 0.34, 0.9, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.09, 0.22, 0.5, 10), thr, 0.28, 0.34, 0.9, Math.PI / 2);
    this.group.scale.setScalar(1.35);
    this.group.visible = false;
  }

  get position(): THREE.Vector3 {
    return this.group.position;
  }

  get radius(): number {
    return 3.4;
  }

  spawn(at: THREE.Vector3, hpScale = 1): void {
    this.alive = true;
    this.maxHp = Math.round(900 * hpScale);
    this.hp = this.maxHp;
    this.group.visible = true;
    this.group.position.copy(at);
    this.velocity.set(0, 0, 0);
    this.state = 'duel';
    this.stateT = 0;
    this.phaseT = 0;
  }

  kill(): void {
    this.alive = false;
    this.group.visible = false;
  }

  private rnd(): number {
    this.rngState = (Math.imul(this.rngState, 1103515245) + 12345) | 0;
    return ((this.rngState >>> 16) & 0xffff) / 65535;
  }

  /** Returns events this frame: shots to fire, blink teleport target, lunge. */
  update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    difficulty: number,
  ): { shots: THREE.Vector3[]; blinkTo: THREE.Vector3 | null; lungeBeam: boolean } {
    const out: { shots: THREE.Vector3[]; blinkTo: THREE.Vector3 | null; lungeBeam: boolean } = {
      shots: [], blinkTo: null, lungeBeam: false,
    };
    if (!this.alive) return out;
    this.phaseT += dt;
    this.stateT -= dt;
    const hpFrac = this.hp / this.maxHp;
    const enraged = hpFrac < 0.35;

    const toPlayer = new THREE.Vector3().subVectors(playerPos, this.position);
    const dist = toPlayer.length();
    toPlayer.normalize();

    const desiredVel = new THREE.Vector3();

    switch (this.state) {
      case 'duel': {
        // aggressive orbiting strafe at 42m, closing at times
        this.strafeDir = this.rnd() < dt * 0.3 ? -this.strafeDir : this.strafeDir;
        const tangent = new THREE.Vector3(-toPlayer.z, 0, toPlayer.x).multiplyScalar(this.strafeDir);
        const radial = toPlayer.clone().multiplyScalar(dist > 46 ? 16 : dist < 30 ? -10 : 0);
        desiredVel.copy(tangent).multiplyScalar(26 * (enraged ? 1.35 : 1)).add(radial);
        desiredVel.y += Math.sin(elapsed * 2.1) * 7;
        // attack cadence
        if (this.phaseT > 1.15 / difficulty) {
          this.phaseT = 0;
          const roll = this.rnd();
          if (roll < 0.3 && dist < 150) {
            // fan volley toward player
            for (let i = -1; i <= 1; i++) {
              const dir = toPlayer.clone()
                .add(new THREE.Vector3(i * 0.06, i * 0.02, 0).applyQuaternion(this.group.quaternion))
                .normalize();
              out.shots.push(dir);
            }
          } else if (roll < 0.55) {
            this.state = 'blink';
            this.stateT = 0.28;
            const ang = this.rnd() * Math.PI * 2;
            out.blinkTo = new THREE.Vector3(
              playerPos.x + Math.cos(ang) * 34,
              playerPos.y + this.rnd() * 10 - 2,
              playerPos.z + Math.sin(ang) * 34,
            );
          } else if (dist < 110) {
            this.state = 'lunge';
            this.stateT = 0.7;
            out.lungeBeam = true;
            desiredVel.copy(toPlayer).multiplyScalar(70);
          } else {
            out.shots.push(toPlayer.clone());
          }
        }
        break;
      }
      case 'blink': {
        desiredVel.set(0, 0, 0);
        if (this.stateT <= 0) {
          this.state = 'duel';
          this.phaseT = 0.5;
        }
        break;
      }
      case 'lunge': {
        desiredVel.copy(toPlayer).multiplyScalar(64);
        if (this.stateT <= 0) {
          this.state = enraged && this.rnd() < 0.4 ? 'blink' : 'duel';
          this.stateT = 0.3;
          this.phaseT = 0.4;
        }
        break;
      }
      case 'stagger': {
        desiredVel.set(0, 0, 0);
        if (this.stateT <= 0) this.state = 'duel';
        break;
      }
    }

    this.velocity.lerp(desiredVel, Math.min(1, dt * 4));
    this.position.addScaledVector(this.velocity, dt);
    if (this.position.y < 12) this.position.y = 12;

    // face player
    const lookQ = new THREE.Quaternion();
    const m = new THREE.Matrix4().lookAt(this.position, playerPos, new THREE.Vector3(0, 1, 0));
    lookQ.setFromRotationMatrix(m);
    this.group.quaternion.slerp(lookQ, Math.min(1, dt * 6));

    // wing flap subtle
    this.wingL.rotation.z = 0.14 + Math.sin(elapsed * 3) * 0.06;
    this.wingR.rotation.z = -0.14 - Math.sin(elapsed * 3) * 0.06;
    // core pulse; enrage redder
    const pulse = 1.6 + Math.sin(elapsed * 6) * 0.5 + (enraged ? 1.2 : 0);
    this.coreMat.color.setHSL(enraged ? 0.02 : 0.11, 1, 0.45 + Math.sin(elapsed * 6) * 0.1);
    this.core.scale.setScalar(1 + Math.sin(elapsed * 5) * 0.12);
    void pulse;
    return out;
  }

  damage(amount: number): boolean {
    if (!this.alive) return false;
    this.hp -= amount;
    this.coreMat.color.set(0xffffff);
    if (this.hp <= 0) {
      this.kill();
      return true;
    }
    if (this.hp < this.maxHp * 0.5 && this.state === 'duel' && this.rnd() < 0.3) {
      this.state = 'stagger';
      this.stateT = 0.8;
    }
    return false;
  }
}
