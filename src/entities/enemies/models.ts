import * as THREE from 'three';
import { hexShieldMaterial } from '../../render/materials';
import type { EnemyKind } from '../../systems/threatlock';

export interface EnemyVisual {
  group: THREE.Group;
  core: THREE.Mesh;
  coreMat: THREE.MeshStandardMaterial;
  bodyMats: THREE.MeshStandardMaterial[];
  shieldMesh: THREE.Mesh | null;
  shieldMat: THREE.ShaderMaterial | null;
  muzzle: THREE.Object3D;
  radius: number;
  hitFlash: number; // decays in update
}

const HULL = 0x4a3b4f;
const HULL2 = 0x2e3444;

/** Build an original enemy drone from primitives. Each kind has a distinct
 * silhouette: Swarmer (dart), Gunship (heavy turret barge), Shieldbearer
 * (ring emitter), Lancer (needle), Bomber (fat carrier). */
export function buildEnemy(kind: EnemyKind): EnemyVisual {
  const group = new THREE.Group();
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0x1a0f14,
    emissive: 0xff3322,
    emissiveIntensity: 2.4,
    metalness: 0.3,
    roughness: 0.4,
  });
  const bodyMats: THREE.MeshStandardMaterial[] = [];
  const body = (color: number, metal = 0.75, rough = 0.42) => {
    const m = new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough });
    bodyMats.push(m);
    return m;
  };
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    group.add(m);
    return m;
  };
  const muzzle = new THREE.Object3D();

  let core: THREE.Mesh;
  let radius: number;

  switch (kind) {
    case 'swarmer': {
      radius = 1.7;
      // dart body + swept fins + glowing eye core
      add(new THREE.ConeGeometry(0.75, 3.4, 8), body(HULL), 0, 0, 0, -Math.PI / 2);
      add(new THREE.BoxGeometry(2.6, 0.12, 0.9), body(HULL2), 0, 0, 0.9, 0, 0, 0.1);
      add(new THREE.BoxGeometry(0.12, 1.1, 0.8), body(HULL2), 0, 0.4, 1.1);
      core = add(new THREE.SphereGeometry(0.42, 12, 10), coreMat, 0, 0.1, -0.9);
      muzzle.position.set(0, 0, -1.9);
      group.add(muzzle);
      break;
    }
    case 'gunship': {
      radius = 4.2;
      add(new THREE.BoxGeometry(5.2, 2.4, 7), body(HULL), 0, 0, 0);
      add(new THREE.BoxGeometry(3.4, 1.4, 3), body(HULL2), 0, 1.6, -0.6);
      // twin turret barrels
      add(new THREE.CylinderGeometry(0.28, 0.34, 3.4, 10), body(0x596273), -1.3, -0.4, -4.6, Math.PI / 2);
      add(new THREE.CylinderGeometry(0.28, 0.34, 3.4, 10), body(0x596273), 1.3, -0.4, -4.6, Math.PI / 2);
      // side pods / engines
      add(new THREE.CylinderGeometry(0.9, 1.15, 5.4, 12), body(HULL2), -3.3, 0.4, 0.6, Math.PI / 2);
      add(new THREE.CylinderGeometry(0.9, 1.15, 5.4, 12), body(HULL2), 3.3, 0.4, 0.6, Math.PI / 2);
      // glowing engine vents
      const ventMat = new THREE.MeshBasicMaterial({ color: 0xff7744 });
      add(new THREE.CircleGeometry(0.8, 14), ventMat, -3.3, 0.4, 3.35);
      add(new THREE.CircleGeometry(0.8, 14), ventMat, 3.3, 0.4, 3.35);
      core = add(new THREE.SphereGeometry(0.95, 16, 12), coreMat, 0, -0.9, -2.2);
      muzzle.position.set(0, -0.6, -6.4);
      group.add(muzzle);
      break;
    }
    case 'shieldbearer': {
      radius = 3.4;
      add(new THREE.CylinderGeometry(1.5, 2.1, 4.2, 10), body(HULL), 0, 0, 0, Math.PI / 2);
      // emitter ring
      const ring = add(new THREE.TorusGeometry(2.5, 0.32, 10, 26), body(0x8a6d3b, 0.9, 0.3), 0, 0, -0.4);
      ring.rotation.x = 0.2;
      // fins
      add(new THREE.BoxGeometry(0.16, 2.4, 1.6), body(HULL2), -1.9, 0.9, 1.2, 0, 0, 0.5);
      add(new THREE.BoxGeometry(0.16, 2.4, 1.6), body(HULL2), 1.9, 0.9, 1.2, 0, 0, -0.5);
      core = add(new THREE.OctahedronGeometry(0.85), coreMat, 0, 0, -1.6);
      muzzle.position.set(0, 0, -3);
      group.add(muzzle);
      break;
    }
    case 'lancer': {
      radius = 2.2;
      // long needle hull
      add(new THREE.CylinderGeometry(0.22, 0.9, 7.5, 10), body(HULL), 0, 0, 0.6, Math.PI / 2);
      add(new THREE.ConeGeometry(0.5, 2.2, 10), body(HULL2), 0, 0, -3.9, -Math.PI / 2);
      // side rails
      add(new THREE.BoxGeometry(0.18, 0.5, 4.6), body(HULL2), -0.85, 0, 0.8);
      add(new THREE.BoxGeometry(0.18, 0.5, 4.6), body(HULL2), 0.85, 0, 0.8);
      // charge orb at nose
      core = add(new THREE.SphereGeometry(0.55, 14, 12), coreMat, 0, 0, -2.6);
      muzzle.position.set(0, 0, -5.2);
      group.add(muzzle);
      break;
    }
    case 'bomber': {
      radius = 4.6;
      add(new THREE.SphereGeometry(2.6, 16, 12), body(HULL), 0, 0, 0);
      (group.children[group.children.length - 1] as THREE.Mesh).scale.set(1, 0.85, 1.5);
      // bomb bay doors + belly charge
      add(new THREE.BoxGeometry(2.2, 0.7, 3.4), body(HULL2), 0, -2.1, 0.3);
      // wings + engines
      add(new THREE.BoxGeometry(7.5, 0.3, 1.8), body(HULL2), 0, 0.9, 1.6, 0, 0, 0.06);
      add(new THREE.CylinderGeometry(0.7, 0.95, 3.6, 10), body(HULL), -3.2, 0.7, 1.6, Math.PI / 2);
      add(new THREE.CylinderGeometry(0.7, 0.95, 3.6, 10), body(HULL), 3.2, 0.7, 1.6, Math.PI / 2);
      core = add(new THREE.SphereGeometry(1.15, 16, 12), coreMat, 0, -1.4, -2.4);
      muzzle.position.set(0, -1, -4.4);
      group.add(muzzle);
      break;
    }
    default: {
      radius = 2.5;
      core = add(new THREE.SphereGeometry(0.7, 12, 10), coreMat, 0, 0, 0);
      break;
    }
  }

  // Shield dome for shieldbearer (hex Fresnel shader)
  let shieldMesh: THREE.Mesh | null = null;
  let shieldMat: THREE.ShaderMaterial | null = null;
  if (kind === 'shieldbearer') {
    shieldMat = hexShieldMaterial(0xf59e0b);
    shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(15, 24, 16), shieldMat);
    shieldMesh.visible = false;
    group.add(shieldMesh);
  }

  return { group, core, coreMat, bodyMats, shieldMesh, shieldMat, muzzle, radius, hitFlash: 0 };
}

export function flashHit(visual: EnemyVisual, amount = 1): void {
  visual.hitFlash = Math.min(1.5, visual.hitFlash + amount);
}

export function updateVisual(
  visual: EnemyVisual,
  dt: number,
  elapsed: number,
  opts: { priority: boolean; shieldActive: boolean; charging: boolean },
): void {
  visual.hitFlash = Math.max(0, visual.hitFlash - dt * 5);
  const flash = visual.hitFlash;
  const pulse = opts.priority
    ? 3.2 + Math.sin(elapsed * 14) * 1.4
    : opts.charging
      ? 2 + Math.sin(elapsed * 8) * 0.6
      : 2.0 + Math.sin(elapsed * 3.4) * 0.35;
  visual.coreMat.emissiveIntensity = pulse + flash * 5;
  visual.coreMat.emissive.setHex(flash > 0.25 ? 0xffffff : 0xff3322);
  for (const m of visual.bodyMats) {
    m.emissive.setHex(0xffffff);
    m.emissiveIntensity = flash * 0.85;
  }
  if (visual.shieldMesh && visual.shieldMat) {
    visual.shieldMesh.visible = opts.shieldActive;
    visual.shieldMat.uniforms['uTime']!.value = elapsed;
    visual.shieldMat.uniforms['uHit']!.value = flash * 0.8;
  }
  // idle hover bob handled by AI; core spin for flair
  visual.core.rotation.y += dt * (opts.priority ? 4 : 1.5);
}
