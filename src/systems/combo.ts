export type ComboTier = 0 | 1 | 2 | 3; // x1 x2 x4 x8

export const TIER_MULTIPLIERS = [1, 2, 4, 8] as const;
export const TIER_NAMES = ['', 'x2', 'x4', 'UNSTOPPABLE'] as const;

/** Combo math. Killing a Priority Threat raises the tier and refreshes the
 * timer at full length; killing a normal enemy while a Priority Threat is
 * alive decays the timer faster (rewards attention, not spray-and-pray). */
export class ComboSystem {
  tier: ComboTier = 0;
  /** seconds remaining */
  timer = 0;
  maxTimer = 6;
  highestTier: ComboTier = 0;
  kills = 0;

  get multiplier(): number {
    return TIER_MULTIPLIERS[this.tier];
  }

  get active(): boolean {
    return this.kills > 0 && this.timer > 0;
  }

  addKill(wasPriority: boolean, priorityAlive: boolean): ComboTier {
    this.kills++;
    if (wasPriority) {
      this.tier = Math.min(3, this.tier + 1) as ComboTier;
      this.timer = this.maxTimer;
    } else {
      this.timer = priorityAlive ? Math.min(this.timer + 1.2, this.maxTimer * 0.6) : this.maxTimer;
      if (this.timer <= 0) this.timer = 2.5;
    }
    if (this.tier > this.highestTier) this.highestTier = this.tier;
    return this.tier;
  }

  update(dt: number, priorityAlive: boolean): void {
    if (this.timer <= 0) return;
    const decay = priorityAlive ? 1.7 : 1;
    this.timer -= dt * decay;
    if (this.timer <= 0) {
      this.timer = 0;
      this.tier = 0;
      this.kills = 0;
    }
  }

  reset(): void {
    this.tier = 0;
    this.timer = 0;
    this.kills = 0;
    this.highestTier = 0;
  }
}

/** Score for a kill: base * combo multiplier, Priority Threats pay double. */
export function killScore(base: number, tier: ComboTier, wasPriority: boolean): number {
  const mult = TIER_MULTIPLIERS[tier];
  return Math.round(base * mult * (wasPriority ? 2 : 1));
}

export type Rank = 'C' | 'B' | 'A' | 'S' | 'S+';

export function rankForScore(score: number, thresholds: readonly number[]): Rank {
  // thresholds: [B, A, S, S+] minimums
  if (score >= thresholds[3]!) return 'S+';
  if (score >= thresholds[2]!) return 'S';
  if (score >= thresholds[1]!) return 'A';
  if (score >= thresholds[0]!) return 'B';
  return 'C';
}

const RANK_ORDER: Record<string, number> = { C: 0, B: 1, A: 2, S: 3, 'S+': 4 };

export function rankBetter(a: string, b: string): boolean {
  return (RANK_ORDER[a] ?? -1) > (RANK_ORDER[b] ?? -99);
}

export function starsFor(completed: boolean, starObjectivesMet: number): number {
  if (!completed) return 0;
  return Math.min(3, 1 + Math.max(0, starObjectivesMet));
}
