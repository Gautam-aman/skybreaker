import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, VignetteEffect, NoiseEffect, ChromaticAberrationEffect, HueSaturationEffect, SMAAEffect, DepthOfFieldEffect } from 'postprocessing';
import { DynamicResolution, configFor, type QualityTier } from './quality';

export interface PostFXState {
  focus: boolean; // Focus mode desaturation
  hitChroma: number; // 0..1 chromatic aberration pulse (hits / boost)
  bloomBoost: number; // ultimate beam bloom surge
}

/** WebGL renderer + post pipeline: ACES tone mapping, sRGB output, PMREM
 * procedural night environment, bloom, SMAA, vignette, film grain,
 * chromatic aberration pulses, Focus-mode hue/saturation, and Depth of
 * Field reserved for Photo Mode / cutscenes. */
export class Renderer3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloom: BloomEffect;
  private bloomPass: EffectPass | null = null;
  private focusFx: HueSaturationEffect;
  private chromaFx: ChromaticAberrationEffect;
  private dofFx: DepthOfFieldEffect;
  private dynRes: DynamicResolution;
  tier: QualityTier;
  private fpsSamples: number[] = [];
  avgFps = 60;
  frameMsAvg = 16.7;

  constructor(canvas: HTMLCanvasElement, tier: QualityTier) {
    this.tier = tier;
    const cfg = configFor(tier);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // SMAA pass handles AA; MSAA canvas is wasted with composer quads
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = cfg.shadowMap > 0;
    if (cfg.shadowMap > 0) this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.PerspectiveCamera(68, 1, 0.1, 4000);
    this.dynRes = new DynamicResolution(cfg.pixelRatioCap);

    // Procedural night-sky environment for PBR reflections (tiny, no download).
    this.scene.environment = this.buildEnvironment();
    this.scene.fog = new THREE.FogExp2(0x0a1626, 0.0016);

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new BloomEffect({
      intensity: cfg.bloomStrength,
      luminanceThreshold: 0.55,
      luminanceSmoothing: 0.25,
      mipmapBlur: true,
      radius: 0.72,
    });
    this.bloomPass = new EffectPass(this.camera, this.bloom);
    this.composer.addPass(this.bloomPass);

    this.focusFx = new HueSaturationEffect({ hue: 0, saturation: 0 });
    this.chromaFx = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0, 0),
      radialModulation: true,
      modulationOffset: 0.5,
    });
    const noise = new NoiseEffect({ premultiply: true, blendFunction: 3 }); // OVERLAY-ish subtle
    const vignette = new VignetteEffect({ darkness: 0.72, offset: 0.28 });
    this.dofFx = new DepthOfFieldEffect(this.camera, {
      focusDistance: 40,
      focusRange: 60,
      bokehScale: 3,
    });
    const smaa = new SMAAEffect();
    // Convolution effects (SMAA, ChromaticAberration, Bloom) cannot be merged
    // into a single EffectPass — each needs its own pass. Order: scene ->
    // bloom (HDR luminance) -> color/grade mergeable set -> chroma -> SMAA.
    const fxPass = new EffectPass(
      this.camera,
      this.focusFx,
      noise,
      vignette,
      this.dofFx,
    );
    this.composer.addPass(fxPass);
    const chromaPass = new EffectPass(this.camera, this.chromaFx);
    this.composer.addPass(chromaPass);
    const smaaPass = new EffectPass(this.camera, smaa);
    this.composer.addPass(smaaPass);

    this.applyTier(tier);
    this.resize();
  }

  private envTex: THREE.Texture | null = null;

  private buildEnvironment(): THREE.Texture {
    // Small equirect canvas: deep blue sky, sodium horizon glow, dark ground.
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#0a1e38');
    grad.addColorStop(0.45, '#12304f');
    grad.addColorStop(0.58, '#3a2b18');
    grad.addColorStop(0.62, '#1a1208');
    grad.addColorStop(1, '#05080f');
    g.fillStyle = grad;
    g.fillRect(0, 0, 512, 256);
    // Horizon city glow blobs
    for (let i = 0; i < 40; i++) {
      const x = Math.random() * 512;
      const y = 140 + Math.random() * 25;
      const r = 4 + Math.random() * 14;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, 'rgba(255,166,66,0.55)');
      rg.addColorStop(1, 'rgba(255,166,66,0)');
      g.fillStyle = rg;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.envTex = tex;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromEquirectangular(tex).texture;
    pmrem.dispose();
    return env;
  }

  applyTier(tier: QualityTier): void {
    this.tier = tier;
    const cfg = configFor(tier);
    this.dynRes.setCap(cfg.pixelRatioCap);
    this.renderer.shadowMap.enabled = cfg.shadowMap > 0;
    if (this.bloomPass) this.bloomPass.enabled = cfg.bloom;
    this.dofFx.blendMode.opacity.value = cfg.dof ? 0 : 0;
    this.resize();
  }

  setDOF(enabled: boolean, focusDistance?: number, bokehScale?: number): void {
    // Controlled via blend opacity; only used in Photo Mode and cutscenes.
    this.dofFx.blendMode.opacity.value = enabled ? 0.85 : 0;
    if (focusDistance !== undefined) {
      this.dofFx.cocMaterial.focusDistance = focusDistance;
    }
    if (bokehScale !== undefined) {
      this.dofFx.bokehScale = bokehScale;
    }
  }

  private lastPixelRatio = -1;

  setPixelRatio(pr: number): void {
    // Skip when unchanged — composer.setSize reallocates render targets.
    if (Math.abs(pr - this.lastPixelRatio) < 0.001) return;
    this.lastPixelRatio = pr;
    this.renderer.setPixelRatio(pr);
    // EffectComposer sizes its buffers from the renderer's drawing buffer.
    this.composer.setSize(window.innerWidth, window.innerHeight);
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.setPixelRatio(this.dynRes.pixelRatio);
  }

  /** Render one frame. `frameMs` feeds dynamic resolution + FPS meter. */
  render(
    rawDt: number,
    frameMs: number,
    fx: PostFXState,
    focusTargetDistance = 40,
  ): void {
    this.fpsSamples.push(frameMs);
    if (this.fpsSamples.length > 90) this.fpsSamples.shift();
    this.frameMsAvg = this.fpsSamples.reduce((a, b) => a + b, 0) / Math.max(1, this.fpsSamples.length);
    this.avgFps = this.frameMsAvg > 0 ? 1000 / this.frameMsAvg : 60;
    this.setPixelRatio(this.dynRes.update(frameMs, rawDt));

    // Focus mode: desaturate world (threats keep color via emissive boost).
    const satTarget = fx.focus ? -0.72 : 0;
    this.focusFx.saturation = THREE.MathUtils.lerp(
      this.focusFx.saturation,
      satTarget,
      Math.min(1, rawDt * 10),
    );
    const chroma = fx.hitChroma * 0.0045;
    this.chromaFx.offset.set(chroma, chroma * 0.6);
    const cfg = configFor(this.tier);
    this.bloom.intensity = cfg.bloomStrength + fx.bloomBoost * 2.2;

    if (this.dofFx.blendMode.opacity.value > 0) {
      this.dofFx.cocMaterial.focusDistance = focusTargetDistance;
    }

    this.composer.render();
  }

  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  get triangles(): number {
    return this.renderer.info.render.triangles;
  }

  dispose(): void {
    this.composer.dispose();
    this.renderer.dispose();
    this.envTex?.dispose();
  }
}
