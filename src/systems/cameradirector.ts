import * as THREE from 'three';

/** Third-person chase camera: spring-damped follow, look-ahead, boost FOV
 * kick, banking, hit shake (trauma model), Focus zoom, and free-flyover /
 * cutscene modes. */
export class CameraDirector {
  readonly camera: THREE.PerspectiveCamera;
  trauma = 0;
  private shakeTime = 0;
  fovCurrent = 68;
  mode: 'chase' | 'flyover' | 'cutscene' | 'photo' | 'replay' = 'chase';
  /** cutscene rail */
  railFrom = new THREE.Vector3();
  railTo = new THREE.Vector3();
  railT = 0;
  railDuration = 8;
  lookAtPoint = new THREE.Vector3();
  photoPos = new THREE.Vector3();
  photoYaw = 0;
  photoPitch = 0;
  private lastTarget = new THREE.Vector3();

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  shake(amount: number): void {
    this.addTrauma(amount);
  }

  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerForward: THREE.Vector3,
    playerRoll: number,
    opts: { boosting: boolean; focus: boolean; baseFov: number; reduceMotion: boolean },
  ): void {
    const cam = this.camera;
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    this.shakeTime += dt * 30;

    if (this.mode === 'flyover') {
      this.updateFlyover(dt);
      return;
    }
    if (this.mode === 'cutscene') {
      this.railT += dt;
      const t = Math.min(1, this.railT / Math.max(0.001, this.railDuration));
      const eased = t * t * (3 - 2 * t);
      cam.position.lerpVectors(this.railFrom, this.railTo, eased);
      // gentle arc lift
      cam.position.y += Math.sin(eased * Math.PI) * 14;
      cam.lookAt(this.lookAtPoint);
      cam.rotation.z *= 0.98;
      return;
    }
    if (this.mode === 'photo') {
      cam.position.copy(this.photoPos);
      const dir = new THREE.Vector3(
        Math.sin(this.photoYaw) * Math.cos(this.photoPitch),
        Math.sin(this.photoPitch),
        Math.cos(this.photoYaw) * Math.cos(this.photoPitch),
      );
      cam.lookAt(cam.position.clone().add(dir));
      return;
    }
    // Chase (replay mode drives position externally before calling setReplay)
    const back = new THREE.Vector3().copy(playerForward).multiplyScalar(-1);
    const dist = opts.focus ? 9.5 : 12.5;
    const height = opts.focus ? 2.4 : 3.4;
    const desired = new THREE.Vector3()
      .copy(playerPos)
      .addScaledVector(back, dist)
      .add(new THREE.Vector3(0, height, 0));

    // Spring damping toward desired (frame-rate independent-ish)
    const k = 1 - Math.exp(-dt * 7);
    cam.position.lerp(desired, k);

    const lookTarget = new THREE.Vector3()
      .copy(playerPos)
      .addScaledVector(playerForward, 26)
      .add(new THREE.Vector3(0, 1.2, 0));
    this.lastTarget.lerp(lookTarget, 1 - Math.exp(-dt * 10));
    cam.lookAt(this.lastTarget);
    // Banking: counter-roll partially + boost FOV
    cam.rotation.z += playerRoll * 0.35;

    const targetFov = opts.baseFov + (opts.boosting ? 9 : 0) - (opts.focus ? 10 : 0);
    this.fovCurrent += (targetFov - this.fovCurrent) * Math.min(1, dt * 5);
    if (Math.abs(cam.fov - this.fovCurrent) > 0.05) {
      cam.fov = this.fovCurrent;
      cam.updateProjectionMatrix();
    }

    // Trauma shake (quadratic falloff feels right)
    if (!opts.reduceMotion && this.trauma > 0) {
      const s = this.trauma * this.trauma;
      const t = this.shakeTime;
      cam.position.x += (Math.sin(t * 1.3) + Math.sin(t * 2.7)) * 0.5 * s * 1.4;
      cam.position.y += (Math.cos(t * 1.7) + Math.sin(t * 3.1)) * 0.5 * s * 1.2;
      cam.rotation.z += Math.sin(t * 2.3) * 0.06 * s;
      cam.rotation.x += Math.cos(t * 1.9) * 0.03 * s;
    }
  }

  private flyT = 0;
  private updateFlyover(dt: number): void {
    this.flyT += dt;
    const t = this.flyT;
    const cam = this.camera;
    // Cinematic orbit through the canyon, looking down the ruined boulevard.
    const x = Math.sin(t * 0.045) * 260;
    const z = Math.cos(t * 0.045) * 260 - 60;
    const y = 68 + Math.sin(t * 0.11) * 26;
    cam.position.set(x, y, z);
    cam.lookAt(Math.sin(t * 0.045 + 0.6) * 180, 42, Math.cos(t * 0.045 + 0.6) * 180 - 60);
    if (Math.abs(cam.fov - 60) > 0.05) {
      cam.fov = 60;
      cam.updateProjectionMatrix();
    }
  }

  startCutsceneRail(from: THREE.Vector3, to: THREE.Vector3, lookAt: THREE.Vector3, duration: number): void {
    this.mode = 'cutscene';
    this.railFrom.copy(from);
    this.railTo.copy(to);
    this.lookAtPoint.copy(lookAt);
    this.railT = 0;
    this.railDuration = duration;
  }

  setReplayPosition(pos: THREE.Vector3, look: THREE.Vector3): void {
    this.camera.position.copy(pos);
    this.camera.lookAt(look);
  }

  resetFlyover(): void {
    this.flyT = 0;
    this.mode = 'flyover';
  }
}
