import { rankForScore, starsFor, type Rank } from '../systems/combo';
import type { MissionDefinition } from './definitions';

export interface MissionStats {
  score: number;
  kills: number;
  priorityKills: number;
  highestComboTier: number;
  shotsFired: number;
  shotsHit: number;
  hullDamageTaken: number;
  shieldBreaks: number; // times shield hit zero (star tracking)
  deaths: number;
  timeSec: number;
  domesBroken: number;
  shuttlesSurvived: number;
  shuttlesTotal: number;
  focusMultiKills: number; // releases with >=2 locks that hit
  ultimateCoreKill: boolean;
  optionalCoresDestroyed: number;
  optionalCoresTotal: number;
  mainCoresDestroyed: number; // LEVIATHAN main cores (chest/head/pelvis)
}

export function freshStats(overrides: Partial<MissionStats> = {}): MissionStats {
  return {
    score: 0, kills: 0, priorityKills: 0, highestComboTier: 0,
    shotsFired: 0, shotsHit: 0, hullDamageTaken: 0, shieldBreaks: 0,
    deaths: 0, timeSec: 0, domesBroken: 0, shuttlesSurvived: 0,
    shuttlesTotal: 0, focusMultiKills: 0, ultimateCoreKill: false,
    optionalCoresDestroyed: 0, optionalCoresTotal: 0, mainCoresDestroyed: 0,
    ...overrides,
  };
}

export interface ObjectiveState {
  mainDone: boolean;
  mainProgress: number; // 0..1
  stars: [boolean, boolean];
  completed: boolean;
}

/** Mission-specific main objective + star evaluation. Pure — unit tested. */
export function evaluateMission(def: MissionDefinition, stats: MissionStats): ObjectiveState {
  const accuracy = stats.shotsFired > 0 ? stats.shotsHit / stats.shotsFired : 0;
  switch (def.id) {
    case 'm1':
      return {
        mainDone: stats.kills >= 30,
        mainProgress: Math.min(1, stats.kills / 30),
        stars: [stats.hullDamageTaken <= 0, stats.timeSec < 90],
        completed: stats.kills >= 30,
      };
    case 'm2':
      return {
        mainDone: stats.priorityKills >= 8,
        mainProgress: Math.min(1, stats.priorityKills / 8),
        stars: [stats.highestComboTier >= 2, accuracy >= 0.8 && stats.shotsFired >= 20],
        completed: stats.priorityKills >= 8,
      };
    case 'm3':
      return {
        mainDone: stats.shuttlesSurvived >= 3,
        mainProgress: Math.min(1, stats.shuttlesSurvived / 3),
        stars: [stats.shuttlesSurvived >= 3 && stats.shuttlesTotal <= 3, stats.focusMultiKills >= 3],
        completed: stats.shuttlesSurvived >= 3,
      };
    case 'm4':
      return {
        mainDone: stats.domesBroken >= 5,
        mainProgress: Math.min(1, stats.domesBroken / 5),
        stars: [stats.timeSec < 100, stats.hullDamageTaken <= 0],
        completed: stats.domesBroken >= 5,
      };
    case 'm5':
      // Phases 1–2: destroy 2 of the 3 main cores.
      return {
        mainDone: stats.mainCoresDestroyed >= 2,
        mainProgress: Math.min(1, stats.mainCoresDestroyed / 2),
        stars: [stats.ultimateCoreKill, stats.deaths === 0],
        completed: stats.mainCoresDestroyed >= 2,
      };
    case 'm6': {
      const rank = rankForScore(stats.score, def.rankThresholds);
      // Finale: Sovereign defeated + all 3 Leviathan main cores destroyed.
      const done = stats.mainCoresDestroyed >= 3 && stats.kills >= 1 && stats.score >= 8000;
      return {
        mainDone: done,
        mainProgress: Math.min(1, stats.mainCoresDestroyed / 3),
        stars: [(rank === 'S' || rank === 'S+'), stats.optionalCoresTotal > 0 && stats.optionalCoresDestroyed >= stats.optionalCoresTotal],
        completed: done,
      };
    }
    default:
      return { mainDone: false, mainProgress: 0, stars: [false, false], completed: false };
  }
}

export interface MissionResult {
  completed: boolean;
  stars: number;
  starMet: [boolean, boolean];
  rank: Rank;
  score: number;
}

export function missionResult(def: MissionDefinition, stats: MissionStats): MissionResult {
  const ev = evaluateMission(def, stats);
  const met = ev.stars.filter(Boolean).length;
  return {
    completed: ev.completed,
    stars: starsFor(ev.completed, met),
    starMet: ev.stars,
    rank: rankForScore(stats.score, def.rankThresholds),
    score: stats.score,
  };
}
