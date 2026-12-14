import * as THREE from 'three';

/** Uniform spatial hash for broad-phase hits. Rebuilt each frame from live
 * entities (no allocations beyond bucket arrays reused via clear). */
export class SpatialHash {
  private cell: number;
  private map = new Map<string, number[]>();
  private positions = new Map<number, THREE.Vector3>();

  constructor(cellSize = 24) {
    this.cell = cellSize;
  }

  clear(): void {
    for (const arr of this.map.values()) arr.length = 0;
    this.positions.clear();
  }

  private key(x: number, y: number, z: number): string {
    return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)},${Math.floor(z / this.cell)}`;
  }

  insert(id: number, pos: THREE.Vector3): void {
    this.positions.set(id, pos);
    const k = this.key(pos.x, pos.y, pos.z);
    let arr = this.map.get(k);
    if (!arr) {
      arr = [];
      this.map.set(k, arr);
    }
    arr.push(id);
  }

  /** Query ids within radius of center (checks neighboring cells). */
  query(center: THREE.Vector3, radius: number, out: number[]): number[] {
    out.length = 0;
    const cs = this.cell;
    const min = new THREE.Vector3(
      Math.floor((center.x - radius) / cs),
      Math.floor((center.y - radius) / cs),
      Math.floor((center.z - radius) / cs),
    );
    const max = new THREE.Vector3(
      Math.floor((center.x + radius) / cs),
      Math.floor((center.y + radius) / cs),
      Math.floor((center.z + radius) / cs),
    );
    for (let x = min.x; x <= max.x; x++) {
      for (let y = min.y; y <= max.y; y++) {
        for (let z = min.z; z <= max.z; z++) {
          const arr = this.map.get(`${x},${y},${z}`);
          if (!arr) continue;
          for (const id of arr) {
            const p = this.positions.get(id);
            if (p && p.distanceToSquared(center) <= radius * radius) out.push(id);
          }
        }
      }
    }
    return out;
  }

  /** Ray vs spheres: returns nearest hit id + distance along ray, or null. */
  raycast(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    radiusOf: (id: number) => number,
  ): { id: number; dist: number } | null {
    let bestId = -1;
    let bestDist = maxDist;
    // Sample along the ray with cell-sized steps and query neighborhoods.
    const step = this.cell * 0.7;
    const tmp = new THREE.Vector3();
    const found = new Set<number>();
    const queryOut: number[] = [];
    for (let d = 0; d <= maxDist; d += step) {
      tmp.copy(dir).multiplyScalar(d).add(origin);
      this.query(tmp, this.cell, queryOut);
      for (const id of queryOut) {
        if (found.has(id)) continue;
        found.add(id);
        const p = this.positions.get(id);
        if (!p) continue;
        const toP = new THREE.Vector3().subVectors(p, origin);
        const t = toP.dot(dir);
        if (t < 0 || t > bestDist) continue;
        const closest = new THREE.Vector3().copy(origin).addScaledVector(dir, t);
        const r = radiusOf(id);
        if (closest.distanceToSquared(p) <= r * r) {
          bestId = id;
          bestDist = t;
        }
      }
      if (d + step > maxDist) break;
    }
    return bestId >= 0 ? { id: bestId, dist: bestDist } : null;
  }
}
