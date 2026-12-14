import * as THREE from 'three';
import { Renderer3D } from './render/renderer';
import { detectTier } from './render/quality';
import './style.css';

// Temporary Phase-1 smoke view: procedural night environment + gradient fog.
// Replaced by the full game shell (title flyover) in later phases.
const app = document.getElementById('app')!;
const canvas = document.createElement('canvas');
canvas.id = 'gl';
app.appendChild(canvas);
const hud = document.createElement('div');
hud.id = 'debug-hud';
hud.textContent = 'SKYBREAKER dev — renderer warming up…';
app.appendChild(hud);

const r3d = new Renderer3D(canvas, detectTier());
r3d.scene.background = new THREE.Color(0x0a1626);

let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  r3d.render(dt, dt * 1000, { focus: false, hitChroma: 0, bloomBoost: 0 });
  hud.textContent =
    `FPS ${r3d.avgFps.toFixed(0)} · ${r3d.drawCalls} calls · ${Math.round(r3d.triangles / 1000)}k tris · tier ${r3d.tier}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.addEventListener('resize', () => r3d.resize());
