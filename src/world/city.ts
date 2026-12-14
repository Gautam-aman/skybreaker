import * as THREE from 'three';
import { RNG } from '../core/rng';
import { buildingTexture, groundTexture, glowTexture, smokeTexture } from '../render/materials';

export interface CityConfig {
  seed: number | string;
  detail: number; // 0..1 density multiplier
  extent: number; // half-size of built area (m)
  streetWidth: number;
}

export interface BuildingInstance {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  variant: number;
  ruined: boolean;
  rotY: number;
}

/**
 * Procedural ruined megacity: instanced towers (4 palette variants x intact/
 * ruined), wet reflective streets, rooftop neon beacons, ground fires with
 * smoke columns, drifting embers, and distant glow. Deterministic per seed.
 * Draw calls stay tiny: ~8 instanced meshes + ground + particles.
 */
export class City {
  readonly group = new THREE.Group();
  buildings: BuildingInstance[] = [];
  private colliders: BuildingInstance[] = [];
  private fireLights: THREE.PointLight[] = [];
  private emberPoints: THREE.Points | null = null;
  private emberData: { pos: Float32Array; vel: Float32Array } | null = null;
  private smokeSprites: THREE.Sprite[] = [];
  private smokeMat: THREE.SpriteMaterial;
  private beaconMats: THREE.MeshBasicMaterial[] = [];
  private time = 0;
  private lightningTimer = 6;
  private lightningLight: THREE.PointLight;
  private skyMat: THREE.ShaderMaterial;
  private groundMat: THREE.MeshStandardMaterial;
  private collapseBuildings: THREE.Group[] = [];

  constructor() {
    this.smokeMat = new THREE.SpriteMaterial({
      map: smokeTexture(),
      color: 0x8a94a6,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    this.lightningLight = new THREE.PointLight(0x9db8ff, 0, 2500, 0.6);
    this.lightningLight.position.set(0, 420, -600);
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFlash: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uFlash;
        varying vec3 vDir;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        void main() {
          float h = clamp(vDir.y, -0.1, 1.0);
          vec3 col = mix(vec3(0.055,0.09,0.16), vec3(0.012,0.03,0.09), smoothstep(0.0,0.65,h));
          // horizon fire glow (orange, stronger toward -z invasion front)
          float glowDir = smoothstep(0.2, -0.6, vDir.z) * smoothstep(0.35, 0.0, h);
          col += vec3(0.55,0.22,0.05) * glowDir * (0.75 + 0.25*sin(uTime*0.7));
          col += vec3(0.10,0.22,0.30) * smoothstep(0.5,0.0,h) * 0.6;
          // stars
          vec2 sp = vDir.xz / (0.35 + abs(vDir.y));
          float star = step(0.998, hash(floor(sp*220.0))) * smoothstep(0.15,0.6,h);
          col += vec3(0.7,0.8,1.0) * star * 0.5;
          // cloud bands
          float cloud = sin(vDir.x*6.0 + uTime*0.02) * sin(vDir.z*5.0 - uTime*0.013);
          col += vec3(0.03,0.045,0.07) * smoothstep(0.0,0.5,cloud) * smoothstep(0.05,0.4,h);
          col += vec3(0.35,0.45,0.75) * uFlash;
          gl_FragColor = vec4(col, 1.0);
        }`,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.groundMat = new THREE.MeshStandardMaterial({
      color: 0x8fa3bd,
      roughness: 0.32,
      metalness: 0.72,
      envMapIntensity: 1.1,
    });
  }

  build(cfg: CityConfig): void {
    // clear previous
    this.group.clear();
    this.collapseBuildings = [];
    this.fireLights.forEach((l) => this.group.remove(l));
    this.fireLights = [];
    this.smokeSprites = [];
    this.beaconMats = [];
    this.buildings = [];
    this.colliders = [];

    const rng = new RNG(cfg.seed);
    const extent = cfg.extent;
    void cfg.streetWidth; // street grid painted in ground texture; canyon kept clear below

    // Sky dome
    const sky = new THREE.Mesh(new THREE.SphereGeometry(3200, 24, 16), this.skyMat);
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    this.group.add(sky);

    // Wet ground with fake reflections (high metalness + env map)
    this.groundMat.map = groundTexture();
    this.groundMat.map!.repeat.set(extent * 2 / 128, extent * 2 / 128);
    this.groundMat.needsUpdate = true;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(extent * 2 + 800, extent * 2 + 800),
      this.groundMat,
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.5;
    ground.receiveShadow = true;
    this.group.add(ground);

    // Buildings on a jittered grid, leaving a central plaza + canyon corridor
    const cell = 46;
    const gridHalf = Math.floor((extent / cell) * cfg.detail);
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    boxGeo.translate(0, 0.5, 0);
    const variants: { intact: THREE.InstancedMesh; ruined: THREE.InstancedMesh }[] = [];
    const counts = { intact: 0, ruined: 0 };

    const placements: BuildingInstance[] = [];
    for (let gx = -gridHalf; gx <= gridHalf; gx++) {
      for (let gz = -gridHalf; gz <= gridHalf; gz++) {
        const cx = gx * cell + rng.range(-8, 8);
        const cz = gz * cell + rng.range(-8, 8);
        const distC = Math.hypot(cx, cz);
        if (distC < 90) continue; // central plaza
        // East-west canyon corridor at z ~ 0 for escort mission readability
        if (Math.abs(cz) < 34 && Math.abs(cx) < extent * 0.9) continue;
        const hBase = 26 + rng.range(0, 1) ** 2 * 150;
        const h = Math.min(210, hBase * (1 + (1 - distC / (extent * 1.4)) * 0.7));
        const ruined = rng.chance(0.3);
        placements.push({
          x: cx,
          z: cz,
          w: rng.range(22, 38),
          d: rng.range(22, 38),
          h,
          variant: rng.int(0, 3),
          ruined,
          rotY: rng.chance(0.5) ? 0 : Math.PI / 2,
        });
      }
    }

    for (let v = 0; v < 4; v++) {
      const mkMat = (ruined: boolean) =>
        new THREE.MeshStandardMaterial({
          map: buildingTexture(ruined ? v + 2 : v),
          emissive: 0xffffff,
          emissiveMap: buildingTexture(ruined ? v + 2 : v),
          emissiveIntensity: ruined ? 0.55 : 0.9,
          color: 0x5a6b84,
          roughness: ruined ? 0.95 : 0.6,
          metalness: 0.35,
        });
      const intact = new THREE.InstancedMesh(boxGeo, mkMat(false), placements.length);
      const ruinedM = new THREE.InstancedMesh(boxGeo, mkMat(true), placements.length);
      intact.castShadow = true;
      intact.receiveShadow = true;
      ruinedM.castShadow = true;
      variants.push({ intact, ruined: ruinedM });
    }

    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const perVariant: Record<number, { i: number; r: number }> = {
      0: { i: 0, r: 0 }, 1: { i: 0, r: 0 }, 2: { i: 0, r: 0 }, 3: { i: 0, r: 0 },
    };
    for (const b of placements) {
      e.set(0, b.rotY, 0);
      q.setFromEuler(e);
      pos.set(b.x, 0, b.z);
      scl.set(b.w, b.h, b.d);
      m4.compose(pos, q, scl);
      const slot = perVariant[b.variant]!;
      if (b.ruined) {
        variants[b.variant]!.ruined.setMatrixAt(slot.r++, m4);
        counts.ruined++;
      } else {
        variants[b.variant]!.intact.setMatrixAt(slot.i++, m4);
        counts.intact++;
      }
      this.buildings.push(b);
      this.colliders.push(b);
    }
    for (const v of variants) {
      v.intact.count = perVariant[variants.indexOf(v)]!.i;
      v.ruined.count = perVariant[variants.indexOf(v)]!.r;
      v.intact.instanceMatrix.needsUpdate = true;
      v.ruined.instanceMatrix.needsUpdate = true;
      this.group.add(v.intact);
      this.group.add(v.ruined);
    }

    // Rooftop neon beacons (cyan / amber) — instanced small boxes, pulsing
    const beaconGeo = new THREE.BoxGeometry(3, 1.2, 3);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    this.beaconMats.push(beaconMat);
    const beacons = new THREE.InstancedMesh(beaconGeo, beaconMat, this.buildings.length);
    this.buildings.forEach((b, i) => {
      m4.makeTranslation(b.x, b.h + 0.6, b.z);
      beacons.setMatrixAt(i, m4);
    });
    beacons.instanceMatrix.needsUpdate = true;
    this.group.add(beacons);

    // Ground fires + smoke columns at ruined clusters
    const fireSpots = this.buildings.filter((b) => b.ruined).slice(0, 26);
    const fireGlowMat = new THREE.SpriteMaterial({
      map: glowTexture(),
      color: 0xff7722,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const b of fireSpots) {
      const fx = b.x + rng.range(-b.w, b.w);
      const fz = b.z + rng.range(-b.d, b.d);
      const sprite = new THREE.Sprite(fireGlowMat);
      sprite.position.set(fx, 2.2, fz);
      sprite.scale.setScalar(rng.range(9, 18));
      this.group.add(sprite);
      // smoke column
      for (let s = 0; s < 3; s++) {
        const sm = new THREE.Sprite(this.smokeMat);
        sm.position.set(fx + rng.range(-3, 3), 8 + s * 14, fz + rng.range(-3, 3));
        sm.scale.setScalar(14 + s * 12);
        sm.userData['phase'] = rng.range(0, Math.PI * 2);
        this.smokeSprites.push(sm);
        this.group.add(sm);
      }
      if (this.fireLights.length < 6) {
        const pl = new THREE.PointLight(0xff7733, 900, 220, 1.8);
        pl.position.set(fx, 6, fz);
        this.fireLights.push(pl);
        this.group.add(pl);
      }
    }

    // Drifting embers (single Points system)
    const emberCount = Math.floor(900 * cfg.detail);
    const posArr = new Float32Array(emberCount * 3);
    const velArr = new Float32Array(emberCount * 3);
    for (let i = 0; i < emberCount; i++) {
      posArr[i * 3] = rng.range(-extent, extent);
      posArr[i * 3 + 1] = rng.range(0, 90);
      posArr[i * 3 + 2] = rng.range(-extent, extent);
      velArr[i * 3] = rng.range(-1.5, 2.5);
      velArr[i * 3 + 1] = rng.range(0.6, 2.4);
      velArr[i * 3 + 2] = rng.range(-1, 1);
    }
    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    const emberMat = new THREE.PointsMaterial({
      map: glowTexture(),
      color: 0xffaa33,
      size: 1.6,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const embers = new THREE.Points(emberGeo, emberMat);
    embers.frustumCulled = false;
    this.emberPoints = embers;
    this.emberData = { pos: posArr, vel: velArr };
    this.group.add(embers);

    this.group.add(this.lightningLight);
  }

  /** Register a building cluster that can collapse in the finale (M6). */
  registerCollapsible(near: THREE.Vector3, meshes: THREE.Group): void {
    meshes.position.copy(near);
    meshes.userData['near'] = near.clone();
    this.collapseBuildings.push(meshes);
    this.group.add(meshes);
  }

  triggerCollapse(index: number): void {
    const g = this.collapseBuildings[index];
    if (g) g.userData['collapsing'] = true;
  }

  /** Effective half-extents honoring the building's 90° rotation. */
  private halfExtents(b: BuildingInstance): { hw: number; hd: number } {
    return Math.abs(b.rotY - Math.PI / 2) < 0.01
      ? { hw: b.d / 2, hd: b.w / 2 }
      : { hw: b.w / 2, hd: b.d / 2 };
  }

  /** Simple AABB collision for flight (buildings). Returns penetration push. */
  collide(pos: THREE.Vector3, radius = 1.6): THREE.Vector3 | null {
    for (const b of this.colliders) {
      const { hw, hd } = this.halfExtents(b);
      if (
        pos.x > b.x - hw - radius && pos.x < b.x + hw + radius &&
        pos.z > b.z - hd - radius && pos.z < b.z + hd + radius &&
        pos.y < b.h + radius && pos.y > -2
      ) {
        const dxl = pos.x - (b.x - hw - radius);
        const dxr = b.x + hw + radius - pos.x;
        const dzl = pos.z - (b.z - hd - radius);
        const dzr = b.z + hd + radius - pos.z;
        const dTop = b.h + radius - pos.y;
        const minD = Math.min(dxl, dxr, dzl, dzr, dTop);
        if (minD === dTop) return new THREE.Vector3(0, dTop, 0);
        if (minD === dxl) return new THREE.Vector3(-dxl, 0, 0);
        if (minD === dxr) return new THREE.Vector3(dxr, 0, 0);
        if (minD === dzl) return new THREE.Vector3(0, 0, -dzl);
        return new THREE.Vector3(0, 0, dzr);
      }
    }
    return null;
  }

  /** Nearest building top height near a point (for spawn clearance). */
  groundHeightAt(x: number, z: number): number {
    let h = 0;
    for (const b of this.colliders) {
      const { hw, hd } = this.halfExtents(b);
      if (Math.abs(x - b.x) < hw + 6 && Math.abs(z - b.z) < hd + 6) {
        h = Math.max(h, b.h);
      }
    }
    return h;
  }

  /** Raise a spawn point clear of any building at (x,z); returns adjusted y. */
  clearHeightAt(x: number, y: number, z: number, margin = 14): number {
    return Math.max(y, this.groundHeightAt(x, z) + margin);
  }

  update(dt: number, elapsed: number): void {
    this.time = elapsed;
    this.skyMat.uniforms['uTime']!.value = elapsed;

    // Lightning in the clouds: rare double-flash + directional light pulse
    this.lightningTimer -= dt;
    let flash = 0;
    if (this.lightningTimer <= 0) {
      this.lightningTimer = 4 + Math.random() * 12;
      flash = 0.35 + Math.random() * 0.3;
      this.lightningLight.intensity = 60000;
      this.lightningLight.position.set(
        (Math.random() - 0.5) * 1400,
        380 + Math.random() * 120,
        -700 + Math.random() * 400,
      );
    } else {
      this.lightningLight.intensity = Math.max(0, this.lightningLight.intensity - dt * 90000);
    }
    this.skyMat.uniforms['uFlash']!.value = flash * (0.6 + 0.4 * Math.sin(elapsed * 40));

    // Beacon pulse
    const pulse = 0.65 + 0.35 * Math.sin(elapsed * 2.2);
    for (const m of this.beaconMats) m.color.setRGB(0.13 * pulse, 0.83 * pulse, 0.93 * pulse);

    // Fire flicker
    this.fireLights.forEach((l, i) => {
      l.intensity = 850 + Math.sin(elapsed * 9 + i * 2.1) * 180 + Math.sin(elapsed * 23 + i) * 90;
    });

    // Smoke drift
    for (const sm of this.smokeSprites) {
      const ph = (sm.userData['phase'] as number) ?? 0;
      sm.position.x += Math.sin(elapsed * 0.3 + ph) * dt * 1.4;
      sm.position.y += dt * 1.1;
      if (sm.position.y > 90) sm.position.y = 8;
      const s = sm.scale.x + dt * 2.2;
      sm.scale.setScalar(s > 60 ? 16 : s);
    }

    // Embers rise & wrap
    if (this.emberPoints && this.emberData) {
      const { pos, vel } = this.emberData;
      for (let i = 0; i < vel.length; i += 3) {
        pos[i] = pos[i]! + vel[i]! * dt + Math.sin(elapsed * 2 + i) * dt * 2;
        pos[i + 1] = pos[i + 1]! + vel[i + 1]! * dt;
        pos[i + 2] = pos[i + 2]! + vel[i + 2]! * dt;
        if (pos[i + 1]! > 95) pos[i + 1] = 1;
        if (pos[i]! > 700) pos[i] = -700;
        if (pos[i]! < -700) pos[i] = 700;
      }
      (this.emberPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    // Collapsing set-pieces sink and tilt
    for (const g of this.collapseBuildings) {
      if (g.userData['collapsing']) {
        g.position.y -= dt * 3.2;
        g.rotation.z = Math.min(0.12, g.rotation.z + dt * 0.05);
      }
    }
    void this.time;
  }
}
