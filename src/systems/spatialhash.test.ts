import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SpatialHash } from './spatialhash';

describe('spatial hash', () => {
  it('queries nearby ids', () => {
    const h = new SpatialHash(20);
    h.insert(1, new THREE.Vector3(0, 0, 0));
    h.insert(2, new THREE.Vector3(10, 0, 0));
    h.insert(3, new THREE.Vector3(500, 0, 0));
    const out: number[] = [];
    h.query(new THREE.Vector3(2, 0, 0), 15, out);
    expect(out).toContain(1);
    expect(out).toContain(2);
    expect(out).not.toContain(3);
  });

  it('raycasts to nearest sphere', () => {
    const h = new SpatialHash(20);
    h.insert(7, new THREE.Vector3(0, 0, -60));
    h.insert(9, new THREE.Vector3(0, 0, -120));
    h.insert(11, new THREE.Vector3(80, 0, -60));
    const hit = h.raycast(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 300, () => 4);
    expect(hit?.id).toBe(7);
    expect(hit?.dist).toBeGreaterThan(50);
    expect(hit?.dist).toBeLessThan(70);
  });

  it('misses when nothing is in the path', () => {
    const h = new SpatialHash(20);
    h.insert(1, new THREE.Vector3(50, 0, -60));
    const hit = h.raycast(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 300, () => 3);
    expect(hit).toBeNull();
  });
});
