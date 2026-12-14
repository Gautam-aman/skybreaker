import { describe, expect, it } from 'vitest';
import { arcDash, comboLabel, formatTime, formatScore, lowHealthPulse, offscreenAngle } from './hud';

describe('hud helpers', () => {
  it('arc dash clamps', () => {
    expect(arcDash(0.5, 100)).toBe(50);
    expect(arcDash(2, 100)).toBe(100);
    expect(arcDash(-1, 100)).toBe(0);
  });

  it('combo labels per tier', () => {
    expect(comboLabel(0, 1)).toBe('');
    expect(comboLabel(1, 0.5)).toBe('x2');
    expect(comboLabel(2, 0.5)).toBe('x4');
    expect(comboLabel(3, 0.1)).toBe('UNSTOPPABLE');
  });

  it('offscreen angle wraps', () => {
    expect(offscreenAngle(0, 0)).toBe(0);
    expect(Math.abs(offscreenAngle(3, -3))).toBeLessThan(0.3);
    expect(offscreenAngle(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2, 3);
  });

  it('low health pulses only when hurt', () => {
    expect(lowHealthPulse(0.8, 1)).toBe(0);
    expect(lowHealthPulse(0.1, 1)).toBeGreaterThan(0);
  });

  it('formatting', () => {
    expect(formatTime(75)).toBe('1:15');
    expect(formatScore(12345)).toBe('12,345');
  });
});
