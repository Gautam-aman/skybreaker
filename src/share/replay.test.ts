import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ReplayRecorder, type ReplayFrame } from './replay';
import { buildShareCard, xIntentUrl } from './sharecard';
import { missionById } from '../missions/definitions';
import { freshStats, missionResult } from '../missions/objectives';

function frame(t: number, x: number): ReplayFrame {
  return {
    t,
    playerPos: new THREE.Vector3(x, 0, 0),
    playerQuat: new THREE.Quaternion(),
    enemies: new Map(),
    cameraPos: new THREE.Vector3(x, 5, 10),
  };
}

describe('replay recorder', () => {
  it('records at ~30Hz and reports duration', () => {
    const r = new ReplayRecorder();
    for (let i = 0; i < 90; i++) r.record(1 / 30 + 0.001, frame(i / 30, i));
    expect(r.hasReplay).toBe(true);
    expect(r.duration).toBeGreaterThan(2);
    expect(r.duration).toBeLessThan(3.2);
  });

  it('playback starts and finishes', () => {
    const r = new ReplayRecorder();
    for (let i = 0; i < 60; i++) r.record(1 / 30 + 0.001, frame(i / 30, i));
    expect(r.startPlayback()).toBe(true);
    let done = false;
    for (let i = 0; i < 200 && !done; i++) {
      const u = r.update(0.5);
      if (u?.done) done = true;
    }
    expect(done).toBe(true);
    expect(r.playing).toBe(false);
  });

  it('sampleAt interpolates between frames', () => {
    const r = new ReplayRecorder();
    for (let i = 0; i < 30; i++) r.record(1 / 30 + 0.001, frame(i / 30, i * 10));
    const s = r.sampleAt(0.5);
    expect(s).not.toBeNull();
    const x = THREE.MathUtils.lerp(s!.a.playerPos.x, s!.b.playerPos.x, s!.f);
    expect(x).toBeGreaterThan(120);
    expect(x).toBeLessThan(180);
  });
});

describe('share card', () => {
  it('builds a 1200x675 canvas (node fallback skips draw)', () => {
    // In Node, document is unavailable; this test only runs in browser-like envs.
    if (typeof document === 'undefined') {
      expect(xIntentUrl('hi', 'https://x.example')).toContain('twitter.com/intent/tweet');
      return;
    }
    const def = missionById('m1');
    const result = missionResult(def, freshStats({ kills: 30, score: 12345, timeSec: 70 }));
    const c = buildShareCard({
      mission: def, result, maxComboTier: 2, timeSec: 70, screenshot: null, gameUrl: 'https://example.com/',
    });
    expect(c.width).toBe(1200);
    expect(c.height).toBe(675);
  });
});
