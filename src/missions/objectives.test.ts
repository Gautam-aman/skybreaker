import { describe, expect, it } from 'vitest';
import { missionById } from './definitions';
import { evaluateMission, freshStats, missionResult } from './objectives';

describe('mission objectives', () => {
  it('M1 completes at 30 kills with star logic', () => {
    const def = missionById('m1');
    const s = freshStats({ kills: 30, hullDamageTaken: 0, timeSec: 80 });
    const ev = evaluateMission(def, s);
    expect(ev.completed).toBe(true);
    expect(ev.stars).toEqual([true, true]);
    expect(missionResult(def, s).stars).toBe(3);
    const hurt = freshStats({ kills: 30, hullDamageTaken: 5, timeSec: 120 });
    expect(evaluateMission(def, hurt).stars).toEqual([false, false]);
    expect(missionResult(def, hurt).stars).toBe(1);
  });

  it('M2 needs 8 priority kills, x4 combo star, accuracy star', () => {
    const def = missionById('m2');
    const s = freshStats({ priorityKills: 8, highestComboTier: 2, shotsFired: 50, shotsHit: 42 });
    const ev = evaluateMission(def, s);
    expect(ev.completed).toBe(true);
    expect(ev.stars[0]).toBe(true);
    expect(ev.stars[1]).toBe(true);
  });

  it('M4 dome counter drives completion', () => {
    const def = missionById('m4');
    expect(evaluateMission(def, freshStats({ domesBroken: 4 })).completed).toBe(false);
    expect(evaluateMission(def, freshStats({ domesBroken: 5 })).completed).toBe(true);
  });

  it('ranks scale with score thresholds', () => {
    const def = missionById('m1');
    expect(missionResult(def, freshStats({ score: 100 })).rank).toBe('C');
    expect(missionResult(def, freshStats({ score: 25000 })).rank).toBe('S+');
  });
});
