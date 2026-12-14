import { beforeEach, describe, expect, it } from 'vitest';

// Minimal localStorage stub for the Node test environment.
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
});
import { RNG, dailySeed, hashString } from './rng';
import { migrateSave, defaultSave, SaveSystem } from './save';
import {
  ComboSystem,
  killScore,
  rankForScore,
  rankBetter,
  starsFor,
} from '../systems/combo';
import { selectThreats, type ThreatCandidate } from '../systems/threatlock';

describe('seeded RNG', () => {
  it('is deterministic for the same seed', () => {
    const a = new RNG('neon-city');
    const b = new RNG('neon-city');
    const seqA = Array.from({ length: 8 }, () => a.next());
    const seqB = Array.from({ length: 8 }, () => b.next());
    expect(seqA).toEqual(seqB);
    expect(hashString('x')).not.toBe(hashString('y'));
  });

  it('daily seed is stable per UTC date', () => {
    expect(dailySeed(new Date(Date.UTC(2026, 0, 2, 23)))).toBe('skybreaker-daily-2026-01-02');
    expect(dailySeed(new Date(Date.UTC(2026, 0, 2, 1)))).toBe(dailySeed(new Date(Date.UTC(2026, 0, 2, 22))));
    const r1 = new RNG(dailySeed(new Date(Date.UTC(2026, 0, 2))));
    const r2 = new RNG(dailySeed(new Date(Date.UTC(2026, 0, 3))));
    expect(r1.next()).not.toBe(r2.next());
  });
});

describe('save migration', () => {
  it('returns defaults for junk input', () => {
    expect(migrateSave(null).version).toBe(1);
    expect(migrateSave('nope').totalScore).toBe(0);
    expect(migrateSave(undefined).settings.sensitivity).toBe(1);
  });

  it('keeps valid fields and clamps values', () => {
    const s = migrateSave({
      version: 1,
      stars: { m1: 3 },
      totalScore: 12345.9,
      skin: 99,
      tracerColor: -4,
      leaderboard: [
        { name: 'A', score: 50, date: '2026-01-01' },
        { name: 'B', score: 900, date: '2026-01-02' },
        'garbage',
      ],
    });
    expect(s.stars.m1).toBe(3);
    expect(s.totalScore).toBe(12345);
    expect(s.skin).toBeLessThanOrEqual(4);
    expect(s.tracerColor).toBeGreaterThanOrEqual(0);
    expect(s.leaderboard[0]!.score).toBe(900);
    expect(s.leaderboard).toHaveLength(2);
  });

  it('SaveSystem persists and reloads', () => {
    const key = 'skybreaker-save-v1';
    localStorage.removeItem(key);
    const s1 = new SaveSystem();
    s1.data.totalScore = 777;
    s1.persist();
    const s2 = new SaveSystem();
    expect(s2.data.totalScore).toBe(777);
    expect(s2.data).toEqual(migrateSave(JSON.parse(localStorage.getItem(key)!)));
    expect(defaultSave().leaderboard).toEqual([]);
  });
});

describe('combo math', () => {
  it('priority kills raise tier and refresh timer', () => {
    const c = new ComboSystem();
    c.addKill(true, true);
    expect(c.tier).toBe(1);
    c.addKill(true, true);
    expect(c.tier).toBe(2);
    c.addKill(true, true);
    c.addKill(true, true);
    expect(c.tier).toBe(3);
    expect(c.multiplier).toBe(8);
  });

  it('normal kills decay faster while a priority threat is alive', () => {
    const c = new ComboSystem();
    c.addKill(false, false);
    const t0 = c.timer;
    c.update(1, true);
    const fast = c.timer;
    const c2 = new ComboSystem();
    c2.addKill(false, false);
    c2.update(1, false);
    expect(fast).toBeLessThan(c2.timer);
    expect(t0).toBeGreaterThan(fast);
  });

  it('timer expiry resets tier', () => {
    const c = new ComboSystem();
    c.addKill(true, true);
    c.update(100, false);
    expect(c.tier).toBe(0);
    expect(c.active).toBe(false);
  });

  it('killScore applies multiplier and priority bonus', () => {
    expect(killScore(100, 0, false)).toBe(100);
    expect(killScore(100, 2, false)).toBe(400);
    expect(killScore(100, 2, true)).toBe(800);
  });

  it('ranks and stars', () => {
    expect(rankForScore(0, [100, 500, 2000, 5000])).toBe('C');
    expect(rankForScore(100, [100, 500, 2000, 5000])).toBe('B');
    expect(rankForScore(6000, [100, 500, 2000, 5000])).toBe('S+');
    expect(rankBetter('S', 'A')).toBe(true);
    expect(rankBetter('B', 'S+')).toBe(false);
    expect(starsFor(true, 2)).toBe(3);
    expect(starsFor(true, 0)).toBe(1);
    expect(starsFor(false, 2)).toBe(0);
  });
});

describe('threat lock selection', () => {
  const mk = (p: Partial<ThreatCandidate>): ThreatCandidate => ({
    id: 1,
    kind: 'swarmer',
    threatLevel: 0.2,
    alive: true,
    distance: 50,
    ...p,
  });

  it('prioritizes shieldbearers with active domes', () => {
    const s = selectThreats([
      mk({ id: 1, kind: 'swarmer', threatLevel: 0.9 }),
      mk({ id: 2, kind: 'shieldbearer', threatLevel: 0.1, shieldActive: true }),
    ]);
    expect(s.priorityIds.has(2)).toBe(true);
    expect(s.primaryId).toBe(2);
  });

  it('charging lancers and near-zone bombers are forced', () => {
    const s = selectThreats([
      mk({ id: 1, kind: 'lancer', threatLevel: 0.85 }),
      mk({ id: 2, kind: 'bomber', threatLevel: 0.8 }),
      mk({ id: 3, kind: 'swarmer', threatLevel: 0.95 }),
    ]);
    expect(s.priorityIds.has(1)).toBe(true);
    expect(s.priorityIds.has(2)).toBe(true);
    expect(s.priorityIds.size).toBeLessThanOrEqual(3);
  });

  it('ignores dead enemies and caps at max', () => {
    const s = selectThreats(
      [1, 2, 3, 4, 5].map((i) => mk({ id: i, threatLevel: i / 10, alive: i !== 5 })),
      2,
    );
    expect(s.priorityIds.size).toBe(2);
    expect(s.priorityIds.has(5)).toBe(false);
  });

  it('empty field yields no primary', () => {
    expect(selectThreats([]).primaryId).toBeNull();
  });
});
