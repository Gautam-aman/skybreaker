export interface InputState {
  /** steering: mouse dx/dy accumulated (px), gamepad right stick */
  steerX: number;
  steerY: number;
  thrust: number; // -1..1 (W/S forward/back)
  strafe: number; // -1..1 (A/D)
  rise: boolean;
  fall: boolean;
  boost: boolean;
  fire: boolean;
  focus: boolean;
  ultimatePressed: boolean;
  dodgePressed: boolean;
  pausePressed: boolean;
  photoPressed: boolean;
  replayPressed: boolean;
  debugPressed: boolean;
  touchActive: boolean;
  touchMove: { x: number; y: number };
  touchAim: { x: number; y: number };
}

const fresh = (): InputState => ({
  steerX: 0, steerY: 0, thrust: 0, strafe: 0,
  rise: false, fall: false, boost: false, fire: false, focus: false,
  ultimatePressed: false, dodgePressed: false, pausePressed: false,
  photoPressed: false, replayPressed: false, debugPressed: false,
  touchActive: false, touchMove: { x: 0, y: 0 }, touchAim: { x: 0, y: 0 },
});

/** Unified input: keyboard + mouse (pointer lock) + gamepad + touch.
 * Edge-triggered "pressed" flags are consumed each frame by clearEdges(). */
export class InputSystem {
  state: InputState = fresh();
  usingPointerLock = false;
  onFirstInteraction: (() => void) | null = null;
  private keys = new Set<string>();
  private mouseDown = false;
  private rightDown = false;
  private touchStickId: number | null = null;
  private touchAimId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  private aimLast = { x: 0, y: 0 };
  private interacted = false;

  attach(canvas: HTMLElement): void {
    window.addEventListener('keydown', (e) => {
      this.markInteract();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyQ') this.state.ultimatePressed = true;
      if (e.code === 'KeyE') this.state.dodgePressed = true;
      if (e.code === 'Escape' || e.code === 'KeyP') this.state.pausePressed = e.code === 'Escape';
      if (e.code === 'KeyP') this.state.photoPressed = true;
      if (e.code === 'KeyR') this.state.replayPressed = true;
      if (e.code === 'F3') { this.state.debugPressed = true; e.preventDefault(); }
      if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    document.addEventListener('pointerlockchange', () => {
      this.usingPointerLock = document.pointerLockElement === canvas;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.usingPointerLock) return;
      this.markInteract();
      this.state.steerX += e.movementX;
      this.state.steerY += e.movementY;
    });
    // Window-level so HUD overlays / menus can never swallow fire input.
    window.addEventListener('mousedown', (e) => {
      this.markInteract();
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2) this.rightDown = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
      if (e.button === 2) this.rightDown = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // Touch: left half = virtual stick, right half = aim swipe.
    canvas.addEventListener('touchstart', (e) => {
      this.markInteract();
      this.state.touchActive = true;
      for (const t of Array.from(e.changedTouches)) {
        if (t.clientX < window.innerWidth * 0.45 && this.touchStickId === null) {
          this.touchStickId = t.identifier;
          this.stickOrigin = { x: t.clientX, y: t.clientY };
        } else if (this.touchAimId === null) {
          this.touchAimId = t.identifier;
          this.aimLast = { x: t.clientX, y: t.clientY };
        }
      }
      e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('touchmove', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.touchStickId) {
          const dx = (t.clientX - this.stickOrigin.x) / 60;
          const dy = (t.clientY - this.stickOrigin.y) / 60;
          this.state.touchMove.x = clamp(dx, -1, 1);
          this.state.touchMove.y = clamp(dy, -1, 1);
        } else if (t.identifier === this.touchAimId) {
          this.state.steerX += (t.clientX - this.aimLast.x) * 2.2;
          this.state.steerY += (t.clientY - this.aimLast.y) * 2.2;
          this.aimLast = { x: t.clientX, y: t.clientY };
        }
      }
      e.preventDefault();
    }, { passive: false });
    const endTouch = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.touchStickId) { this.touchStickId = null; this.state.touchMove = { x: 0, y: 0 }; }
        if (t.identifier === this.touchAimId) this.touchAimId = null;
      }
      if (this.touchStickId === null && this.touchAimId === null) this.state.touchActive = false;
    };
    canvas.addEventListener('touchend', endTouch);
    canvas.addEventListener('touchcancel', endTouch);
  }

  private markInteract(): void {
    if (this.interacted) return;
    this.interacted = true;
    this.onFirstInteraction?.();
  }

  requestPointerLock(canvas: HTMLElement): void {
    canvas.requestPointerLock?.();
  }

  exitPointerLock(): void {
    document.exitPointerLock?.();
  }

  /** Refresh continuous axes from keys + gamepad; returns state. */
  poll(touchButtons?: { fire: boolean; focus: boolean; boost: boolean }): InputState {
    const s = this.state;
    const k = this.keys;
    s.thrust = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    s.strafe = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    s.rise = k.has('Space');
    s.fall = k.has('ControlLeft') || k.has('ControlRight') || k.has('KeyC');
    s.boost = k.has('ShiftLeft') || k.has('ShiftRight') || !!touchButtons?.boost;
    s.fire = this.mouseDown || !!touchButtons?.fire;
    s.focus = this.rightDown || !!touchButtons?.focus;

    // Touch stick blends in when present.
    if (this.state.touchActive) {
      s.thrust += -this.state.touchMove.y;
      s.strafe += this.state.touchMove.x;
      if (this.state.touchMove.y < -0.85) s.boost = true;
    }

    // Gamepad (standard mapping): left-stick move, right-stick steer,
    // RT fire, LT focus, RB boost, LB dodge, Y ultimate, Start pause.
    const pads = navigator.getGamepads?.() ?? [];
    for (const gp of pads) {
      if (!gp) continue;
      const ax = (i: number) => gp.axes[i] ?? 0;
      const dz = (v: number) => (Math.abs(v) < 0.18 ? 0 : v);
      s.thrust += -dz(ax(1));
      s.strafe += dz(ax(0));
      s.steerX += dz(ax(2)) * 14;
      s.steerY += dz(ax(3)) * 14;
      const btn = (i: number) => gp.buttons[i]?.pressed ?? false;
      if (btn(7)) s.fire = true;
      if (btn(6)) s.focus = true;
      if (btn(5)) s.boost = true;
      if (btn(4)) s.dodgePressed = true;
      if (btn(3)) s.ultimatePressed = true;
      if (btn(9)) s.pausePressed = true;
      if (btn(0)) s.rise = true;
      if (btn(1)) s.fall = true;
      s.thrust = clamp(s.thrust, -1, 1);
      s.strafe = clamp(s.strafe, -1, 1);
      break;
    }
    return s;
  }

  clearEdges(): void {
    const s = this.state;
    s.steerX = 0;
    s.steerY = 0;
    s.ultimatePressed = false;
    s.dodgePressed = false;
    s.pausePressed = false;
    s.photoPressed = false;
    s.replayPressed = false;
    s.debugPressed = false;
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
