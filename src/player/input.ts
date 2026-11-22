import { clamp } from '@/core/math';

/** Unified input from keyboard, mouse and touch. The simulation reads only this. */
export interface InputState {
  moveX: number;
  moveY: number;
  lookX: number;
  lookY: number;
  run: boolean;
  primary: boolean;
  strike: boolean;
  interact: boolean;
  toggleStand: boolean;
  toggleDive: boolean;
  photo: boolean;
  dragDelta: number;
  ascend: number;
  /** Continuous turn from arrow keys or the screen edge, -1 left .. +1 right. */
  turn: number;
  /** Space held: a keyboard way to reel that does not depend on the mouse at all. */
  reelKey: boolean;
  /** Same as turn, for looking up and down from the screen edge. */
  turnY: number;
  crouch: boolean;
  toggleStow: boolean;
}

export function emptyInput(): InputState {
  return { moveX: 0, moveY: 0, lookX: 0, lookY: 0, run: false, primary: false, strike: false, interact: false, toggleStand: false, toggleDive: false, photo: false, dragDelta: 0, ascend: 0, turn: 0, reelKey: false, turnY: 0, crouch: false, toggleStow: false };
}

/** Clears one-shot flags and accumulated look deltas after each frame. */
export function endFrame(i: InputState): void {
  i.lookX = 0;
  i.lookY = 0;
  i.strike = false;
  i.interact = false;
  i.toggleStand = false;
  i.toggleDive = false;
  i.photo = false;
  i.toggleStow = false;
}

export interface DesktopOptions {
  allowLock(): boolean;
  sensitivity(): number;
  invertY(): boolean;
  isActive(): boolean;
  onMenuKey(key: 'pause' | 'journal' | 'map'): void;
  onPointerLockLost(): void;
  /** Reports whether the mouse is captured, so the HUD can explain the free-cursor mode. */
  onLockChange(locked: boolean): void;
}

/** Keyboard and mouse bindings. Pointer lock is requested on the first click into the world. */
export class DesktopInput {
  private keys = new Set<string>();
  private disposers: (() => void)[] = [];
  private edgeTurn = 0;
  private keyTurn = 0;

  constructor(private el: HTMLElement, private input: InputState, private opts: DesktopOptions) {
    const on = <K extends keyof WindowEventMap>(t: K, fn: (e: WindowEventMap[K]) => void, target: Window | Document | HTMLElement = window): void => {
      target.addEventListener(t, fn as EventListener);
      this.disposers.push(() => target.removeEventListener(t, fn as EventListener));
    };
    on('keydown', (e) => this.key(e, true));
    on('keyup', (e) => this.key(e, false));
    on('blur', () => this.clear());
    on('mousemove', (e) => {
      const k = 0.0027 * this.opts.sensitivity();
      const invert = this.opts.invertY() ? -1 : 1;
      if (this.locked()) {
        this.input.lookX += e.movementX * k;
        this.input.lookY += e.movementY * k * invert;
        return;
      }
      if (!this.opts.isActive() || !this.opts.allowLock() || e.target !== this.el) {
        this.setEdge(0, 0);
        return;
      }
      // Pointer lock is not guaranteed: browsers refuse it after Esc, and some embedded views never
      // grant it. Without it a cursor hits the screen edge, so the outer band keeps the view
      // turning, faster the further out the hidden cursor is.
      this.input.lookX += e.movementX * k * 1.7;
      this.input.lookY += e.movementY * k * 1.7 * invert;
      const band = (v: number, size: number): number => {
        const t = v / size;
        if (t < 0.2) return -(0.2 - t) / 0.2;
        if (t > 0.8) return (t - 0.8) / 0.2;
        return 0;
      };
      this.setEdge(band(e.clientX, window.innerWidth) * 1.6, band(e.clientY, window.innerHeight) * invert);
    });
    on('mouseleave', () => this.setEdge(0, 0), document.documentElement);
    on('mousedown', (e) => {
      if (e.target !== this.el || !this.opts.isActive()) return;
      if (e.button === 0) {
        // The press always counts, whatever pointer lock does. A tap too short to be a cast is
        // ignored by the game, so the click that captures the mouse does no harm.
        this.input.primary = true;
        this.requestLock();
      } else if (e.button === 2) {
        this.input.strike = true;
      }
    });
    on('mouseup', (e) => {
      if (e.button === 0) this.input.primary = false;
    });
    on('contextmenu', (e) => {
      if (e.target === this.el) e.preventDefault();
    });
    const lockChange = (): void => {
      this.opts.onLockChange(this.locked());
      if (this.locked()) {
        this.setEdge(0, 0);
      } else {
        this.clear();
        this.opts.onPointerLockLost();
      }
    };
    document.addEventListener('pointerlockchange', lockChange);
    this.disposers.push(() => document.removeEventListener('pointerlockchange', lockChange));
  }

  private locked(): boolean {
    return document.pointerLockElement === this.el;
  }

  /** Captures the mouse if allowed. Refusal is fine: the free cursor keeps working. */
  requestLock(): void {
    // Touch layouts must never lock the pointer: it would steer every tap to the screen centre.
    if (!this.opts.allowLock() || this.locked()) return;
    try {
      const r = this.el.requestPointerLock() as unknown as Promise<void> | undefined;
      r?.catch?.(() => undefined);
    } catch {
      // Some embedded browsers throw instead of rejecting.
    }
  }

  private setEdge(x: number, y: number): void {
    this.edgeTurn = x;
    this.input.turn = Math.max(-1.6, Math.min(1.6, this.keyTurn + x));
    this.input.turnY = y;
  }

  releaseLock(): void {
    if (this.locked()) document.exitPointerLock();
  }

  private clear(): void {
    this.keys.clear();
    this.input.reelKey = false;
    this.keyTurn = 0;
    this.setEdge(0, 0);
    this.input.moveX = 0;
    this.input.moveY = 0;
    this.input.run = false;
    this.input.primary = false;
    this.input.dragDelta = 0;
    this.input.ascend = 0;
  }

  private key(e: KeyboardEvent, down: boolean): void {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    const c = e.code;
    if (down && e.repeat) return;
    if (down) {
      if (c === 'Escape') this.opts.onMenuKey('pause');
      if (c === 'KeyJ' || c === 'Tab') {
        e.preventDefault();
        this.opts.onMenuKey('journal');
      }
      if (c === 'KeyM') this.opts.onMenuKey('map');
    }
    // Key releases always count; otherwise a key let go inside a menu would stay held forever.
    if (down && !this.opts.isActive()) return;
    if (down) {
      this.keys.add(c);
      if (c === 'Space') {
        e.preventDefault();
        this.input.strike = true;
      }
      if (c === 'KeyF') this.input.interact = true;
      if (c === 'KeyR') this.input.toggleStand = true;
      if (c === 'KeyU') this.input.toggleDive = true;
      if (c === 'KeyP') this.input.photo = true;
      if (c === 'KeyH') this.input.toggleStow = true;
    } else {
      this.keys.delete(c);
    }
    const k = this.keys;
    const axis = (a: string, b: string, a2: string, b2: string): number => (k.has(a) || k.has(a2) ? 1 : 0) - (k.has(b) || k.has(b2) ? 1 : 0);
    this.input.moveX = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    this.keyTurn = (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0);
    this.setEdge(this.edgeTurn, this.input.turnY);
    this.input.moveY = axis('KeyW', 'KeyS', 'ArrowUp', 'ArrowDown');
    this.input.run = k.has('ShiftLeft') || k.has('ShiftRight');
    this.input.dragDelta = (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0);
    this.input.ascend = (k.has('Space') ? 1 : 0) - (k.has('KeyC') ? 1 : 0);
    this.input.crouch = k.has('KeyC');
    this.input.reelKey = k.has('Space');
  }

  dispose(): void {
    this.disposers.forEach((d) => d());
    this.releaseLock();
  }
}

export const clampPitch = (p: number): number => clamp(p, -1.35, 1.35);
