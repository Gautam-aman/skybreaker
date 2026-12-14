import type { EnemyKind } from '../../systems/threatlock';

export interface EnemyConfig {
  hp: number;
  score: number;
  speed: number;
  turnRate: number;
  radius: number;
  /** seconds between attacks */
  attackCooldown: [number, number];
  damagePerHit: number;
  /** explosion scale for VFX */
  explosionScale: number;
}

export const ENEMY_CONFIG: Record<Exclude<EnemyKind, 'leviathan-core' | 'sovereign'>, EnemyConfig> = {
  swarmer: { hp: 1, score: 100, speed: 30, turnRate: 2.6, radius: 1.7, attackCooldown: [2.5, 5], damagePerHit: 4, explosionScale: 0.55 },
  gunship: { hp: 14, score: 400, speed: 11, turnRate: 0.8, radius: 4.2, attackCooldown: [1.8, 3.2], damagePerHit: 9, explosionScale: 1.5 },
  shieldbearer: { hp: 10, score: 600, speed: 13, turnRate: 1.1, radius: 3.4, attackCooldown: [3, 5], damagePerHit: 6, explosionScale: 1.2 },
  lancer: { hp: 7, score: 500, speed: 19, turnRate: 1.4, radius: 2.2, attackCooldown: [3.5, 5.5], damagePerHit: 16, explosionScale: 1.0 },
  bomber: { hp: 16, score: 700, speed: 12, turnRate: 0.9, radius: 4.6, attackCooldown: [4, 6], damagePerHit: 20, explosionScale: 1.9 },
};
