import { describe, expect, it } from 'vitest';
import { configFor, detectTier, type QualityTier } from './quality';
import { ComboSystem } from '../systems/combo';
import { GameClock } from '../core/time';

describe('quality configs', () => {
  it('keeps tiers ordered by capability', () => {
    const tiers: QualityTier[] = ['low', 'medium', 'high', 'ultra'];
    for (let i = 1; i < tiers.length; i++) {
      const prev = configFor(tiers[i - 1]!);
      const cur = configFor(tiers[i]!);
      expect(cur.pixelRatioCap).toBeGreaterThanOrEqual(prev.pixelRatioCap);
      expect(cur.particles).toBeGreaterThanOrEqual(prev.particles);
      expect(cur.cityDetail).toBeGreaterThanOrEqual(prev.cityDetail);
    }
    expect(configFor('low').bloom).toBe(false);
    expect(configFor('high').bloom).toBe(true);
    expect(configFor('high').shadowMap).toBeGreaterThan(0);
  });

  it('detectTier returns a valid tier', () => {
    expect(['low', 'medium', 'high', 'ultra']).toContain(detectTier());
  });
});

describe('game clock', () => {
  it('pins focus slow-mo and releases', () => {
    const clock = new GameClock();
    clock.pin(0.3);
    expect(clock.update(0.016)).toBeCloseTo(0.016 * 0.3, 5);
    clock.pin(null);
    expect(clock.update(0.016)).toBeCloseTo(0.016, 5);
  });

  it('hit-stop overrides scale briefly', () => {
    const clock = new GameClock();
    clock.hitStop(0.05);
    expect(clock.update(0.016)).toBeLessThan(0.001);
    clock.update(0.05);
    expect(clock.scale).toBe(1);
  });

  it('slow-mo pulse expires', () => {
    const clock = new GameClock();
    clock.slowmo(0.1, 0.25);
    clock.update(0.016);
    expect(clock.scale).toBe(0.25);
    // update clamps raw dt to 50ms/frame; step a few frames to expire it.
    for (let i = 0; i < 8; i++) clock.update(0.05);
    expect(clock.scale).toBe(1);
  });
});

describe('combo timer integration', () => {
  it('tier persists while kills keep coming', () => {
    const c = new ComboSystem();
    for (let i = 0; i < 5; i++) {
      c.update(0.5, false);
      c.addKill(true, true);
    }
    expect(c.highestTier).toBe(3);
    expect(c.tier).toBe(3);
  });
});
