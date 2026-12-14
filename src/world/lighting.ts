import * as THREE from 'three';

/** Cinematic lighting rig: cool moon key light, sodium city fill, Leviathan
 * core backlight, and a warm bounce from fires. Shadows on High/Ultra only. */
export class LightingRig {
  readonly group = new THREE.Group();
  moon: THREE.DirectionalLight;
  coreGlow: THREE.PointLight;
  rim: THREE.DirectionalLight;

  constructor(shadowMapSize: number) {
    this.moon = new THREE.DirectionalLight(0x8fb8e8, 1.6);
    this.moon.position.set(-220, 340, -160);
    if (shadowMapSize > 0) {
      this.moon.castShadow = true;
      this.moon.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      this.moon.shadow.camera.left = -260;
      this.moon.shadow.camera.right = 260;
      this.moon.shadow.camera.top = 260;
      this.moon.shadow.camera.bottom = -260;
      this.moon.shadow.camera.far = 1200;
      this.moon.shadow.bias = -0.0004;
    }
    this.group.add(this.moon);
    this.group.add(this.moon.target);

    // Ambient sodium haze from the burning streets
    const amb = new THREE.HemisphereLight(0x2a4a6b, 0x3a2410, 0.85);
    this.group.add(amb);

    // Warm rim from the invasion front (behind -z city edge)
    this.rim = new THREE.DirectionalLight(0xff8c3b, 0.8);
    this.rim.position.set(60, 80, -400);
    this.group.add(this.rim);

    // Leviathan core god-light (activated during boss missions)
    this.coreGlow = new THREE.PointLight(0xff5533, 0, 900, 1.4);
    this.coreGlow.position.set(150, 120, -320);
    this.group.add(this.coreGlow);
  }

  setCoreGlow(intensity: number, pos?: THREE.Vector3): void {
    this.coreGlow.intensity = intensity;
    if (pos) this.coreGlow.position.copy(pos);
  }

  /** Keep the shadow camera centered on the action. */
  follow(target: THREE.Vector3): void {
    this.moon.target.position.copy(target);
    this.moon.target.updateMatrixWorld();
  }
}
