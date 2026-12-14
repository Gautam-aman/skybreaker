export type EnemyKind =
  | 'swarmer'
  | 'gunship'
  | 'shieldbearer'
  | 'lancer'
  | 'bomber'
  | 'leviathan-core'
  | 'sovereign';

export interface ThreatCandidate {
  id: number;
  kind: EnemyKind;
  /** 0..1 urgency from behavior (charging laser, shield up, near civilians...) */
  threatLevel: number;
  alive: boolean;
  /** world distance from player */
  distance: number;
  shieldActive?: boolean;
}

export interface ThreatSelection {
  priorityIds: Set<number>;
  primaryId: number | null;
}

/**
 * Threat Lock: pick 1–3 Priority Threats. Shieldbearers with an active dome
 * and Lancers mid-charge always qualify; otherwise the highest threatLevel
 * candidates win, nearest breaking ties. Pure function — unit tested.
 */
export function selectThreats(candidates: readonly ThreatCandidate[], max = 3): ThreatSelection {
  const alive = candidates.filter((c) => c.alive);
  const forced = alive.filter(
    (c) =>
      (c.kind === 'shieldbearer' && c.shieldActive) ||
      (c.kind === 'lancer' && c.threatLevel >= 0.8) ||
      (c.kind === 'bomber' && c.threatLevel >= 0.75) ||
      c.kind === 'leviathan-core' ||
      c.kind === 'sovereign',
  );
  const rest = alive
    .filter((c) => !forced.includes(c))
    .sort((a, b) => b.threatLevel - a.threatLevel || a.distance - b.distance);
  const picked = [...forced, ...rest].slice(0, Math.max(1, max));
  // Primary = first forced threat if any (shields/charges outrank raw score),
  // otherwise the highest-threat candidate.
  const primaryId = forced[0]?.id ?? picked[0]?.id ?? null;
  return {
    priorityIds: new Set(picked.map((c) => c.id)),
    primaryId,
  };
}

/** Is this candidate currently dangerous enough to glow as a Priority Threat? */
export function isPriorityThreat(c: ThreatCandidate, priorityIds: Set<number>): boolean {
  return c.alive && priorityIds.has(c.id);
}
