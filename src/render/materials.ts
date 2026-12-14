import * as THREE from 'three';
import { RNG } from '../core/rng';

/** Canvas-generated textures shared across the game (keeps download ~0 MB). */

const textureCache = new Map<string, THREE.Texture>();

export function glowTexture(): THREE.Texture {
  return cached('glow', () => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  });
}

export function smokeTexture(): THREE.Texture {
  return cached('smoke', () => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const rng = new RNG(4242);
    for (let i = 0; i < 26; i++) {
      const x = 24 + rng.range(0, 80);
      const y = 24 + rng.range(0, 80);
      const r = rng.range(10, 30);
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, 'rgba(200,205,215,0.16)');
      grad.addColorStop(1, 'rgba(200,205,215,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    return new THREE.CanvasTexture(c);
  });
}

export interface BuildingAtlas {
  texture: THREE.CanvasTexture;
  /** number of window colors packed in atlas columns */
  variants: number;
}

/** Emissive window atlas: columns of lit-window grids in several palettes.
 * Used by instanced buildings via UV offset per instance (custom onBeforeCompile
 * is avoided by using several InstancedMeshes, one per variant). */
export function buildingTexture(variant: number): THREE.CanvasTexture {
  return cached(`building-${variant}`, () => {
    const rng = new RNG(1000 + variant * 77);
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 512;
    const g = c.getContext('2d')!;
    // Facade base
    g.fillStyle = '#0b1524';
    g.fillRect(0, 0, 256, 512);
    // subtle panel lines
    g.strokeStyle = 'rgba(90,120,160,0.18)';
    g.lineWidth = 1;
    for (let y = 0; y < 512; y += 16) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke();
    }
    const litColors = [
      ['#ffd58a', '#ffb35c', '#fff3c4'],
      ['#9be8ff', '#5cc8ff', '#c9f4ff'],
      ['#ffc4e0', '#ff8ac2', '#ffe3f2'],
      ['#b8ffd0', '#7dffb0', '#e6ffee'],
    ][variant % 4]!;
    const cols = 8;
    const rows = 32;
    const cw = 256 / cols;
    const ch = 512 / rows;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const wx = x * cw + 4;
        const wy = y * ch + 3;
        const ww = cw - 8;
        const wh = ch - 6;
        if (rng.chance(0.42)) {
          g.fillStyle = litColors[rng.int(0, litColors.length - 1)]!;
          g.globalAlpha = rng.range(0.55, 1);
          g.fillRect(wx, wy, ww, wh);
          g.globalAlpha = 1;
        } else {
          g.fillStyle = 'rgba(30,48,72,0.9)';
          g.fillRect(wx, wy, ww, wh);
        }
      }
    }
    // Damage streaks (ruined towers)
    if (variant >= 2) {
      g.fillStyle = 'rgba(5,5,8,0.55)';
      for (let i = 0; i < 7; i++) {
        const x = rng.range(0, 256);
        g.fillRect(x, rng.range(0, 200), rng.range(6, 26), rng.range(80, 320));
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }) as THREE.CanvasTexture;
}

export function groundTexture(): THREE.CanvasTexture {
  return cached('ground', () => {
    const rng = new RNG(777);
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d')!;
    g.fillStyle = '#0a0f16';
    g.fillRect(0, 0, 512, 512);
    // wet asphalt noise
    for (let i = 0; i < 9000; i++) {
      const v = rng.range(8, 42);
      g.fillStyle = `rgb(${v},${v + 6},${v + 14})`;
      g.fillRect(rng.range(0, 512), rng.range(0, 512), rng.range(1, 3), rng.range(1, 3));
    }
    // street grid (roads)
    g.fillStyle = 'rgba(16,24,36,1)';
    for (let i = 0; i <= 4; i++) {
      g.fillRect(i * 128 - 14, 0, 28, 512);
      g.fillRect(0, i * 128 - 14, 512, 28);
    }
    g.strokeStyle = 'rgba(255,200,90,0.5)';
    g.setLineDash([18, 22]);
    g.lineWidth = 3;
    for (let i = 0; i <= 4; i++) {
      g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, 512); g.stroke();
      g.beginPath(); g.moveTo(0, i * 128); g.lineTo(512, i * 128); g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }) as THREE.CanvasTexture;
}

export function hexShieldMaterial(color = 0x38bdf8): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uTime: { value: 0 },
      uOpacity: { value: 0.55 },
      uHit: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vPos;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = normalize(-mv.xyz);
        vPos = position;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uHit;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vPos;
      float hex(vec2 p) {
        p = abs(p);
        return max(dot(p, vec2(0.866025, 0.5)), p.x);
      }
      void main() {
        float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);
        vec2 uv = vPos.xy * 0.9 + vPos.z * 0.35;
        float h = hex(fract(uv) - 0.5);
        float lines = smoothstep(0.42, 0.5, h);
        float pulse = 0.85 + 0.15 * sin(uTime * 3.0);
        float a = uOpacity * pulse * (0.25 + fres * 1.4 + lines * 0.35 + uHit * 1.6);
        vec3 col = uColor * (0.8 + fres * 1.6 + uHit * 2.5);
        gl_FragColor = vec4(col, a);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

function cached(key: string, make: () => THREE.Texture): THREE.Texture {
  const hit = textureCache.get(key);
  if (hit) return hit;
  const tex = make();
  textureCache.set(key, tex);
  return tex;
}
