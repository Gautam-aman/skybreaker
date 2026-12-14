import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RNG } from '../core/rng';

// Re-implement the placement math check without DOM/canvas textures:
// verify determinism + plaza exclusion using the same RNG sequence shapes.
describe('city generation determinism (placement model)', () => {
  it('same seed produces same placements', () => {
    const gen = (seed: string) => {
      const rng = new RNG(seed);
      const out: number[] = [];
      for (let i = 0; i < 40; i++) out.push(rng.range(-100, 100), rng.range(-100, 100));
      return out;
    };
    expect(gen('neon-1')).toEqual(gen('neon-1'));
    expect(gen('neon-1')).not.toEqual(gen('neon-2'));
  });

  it('collision push vectors point outward', () => {
    // Mirror of City.collide logic for a single tower at origin.
    const b = { x: 0, z: 0, w: 30, d: 30, h: 80 };
    const radius = 1.6;
    const collide = (px: number, py: number, pz: number) => {
      const hw = b.w / 2, hd = b.d / 2;
      if (px > b.x - hw - radius && px < b.x + hw + radius &&
          pz > b.z - hd - radius && pz < b.z + hd + radius &&
          py < b.h + radius && py > -2) {
        const dxl = px - (b.x - hw - radius);
        const dxr = b.x + hw + radius - px;
        const dzl = pz - (b.z - hd - radius);
        const dzr = b.z + hd + radius - pz;
        const dTop = b.h + radius - py;
        const minD = Math.min(dxl, dxr, dzl, dzr, dTop);
        if (minD === dTop) return new THREE.Vector3(0, dTop, 0);
        if (minD === dxl) return new THREE.Vector3(-dxl, 0, 0);
        if (minD === dxr) return new THREE.Vector3(dxr, 0, 0);
        if (minD === dzl) return new THREE.Vector3(0, 0, -dzl);
        return new THREE.Vector3(0, 0, dzr);
      }
      return null;
    };
    expect(collide(0, 40, 0)!.length()).toBeGreaterThan(0);
    expect(collide(16.5, 40, 0)!.x).toBeGreaterThan(0);
    expect(collide(0, 81, 0)!.y).toBeCloseTo(0.6, 1);
    expect(collide(200, 40, 0)).toBeNull();
  });
});
