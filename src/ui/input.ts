// Merges hand-tracking gestures and the mouse/keyboard fallback into a single
// per-frame input view in CSS pixels.

import type { FireSource, HandState, PipelineOutput } from '../gestures/pipeline';
import type { PinchInput } from '../game/ammo';

export interface Aim {
  handId: number;
  x: number;
  y: number;
  rawX: number;
  rawY: number;
  mouse: boolean;
}

export type InputEvent =
  | { type: 'fire'; x: number; y: number; handId: number; source: FireSource | 'mouse' }
  | { type: 'click'; x: number; y: number }
  | { type: 'pinchStart' | 'pinchHold' | 'pinchEnd'; x: number; y: number; handId: number };

export class InputHub {
  hands: HandState[] = [];
  lastHandsT = 0;
  mouseMode = false;
  private mouseX = -1;
  private mouseY = -1;
  private lastMouseMove = -Infinity;
  private queue: InputEvent[] = [];
  private out: InputEvent[] = [];
  w = 1;
  h = 1;

  constructor(canvas: HTMLCanvasElement) {
    canvas.addEventListener('pointermove', (e) => {
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
      this.lastMouseMove = performance.now();
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
      this.lastMouseMove = performance.now();
      this.queue.push({ type: 'click', x: e.clientX, y: e.clientY });
    });
  }

  /** Called from the tracking callback for every processed frame. */
  feed(out: PipelineOutput): void {
    this.hands = out.hands;
    this.lastHandsT = performance.now();
    for (const e of out.events) {
      if (e.type === 'fire') this.queue.push({ type: 'fire', x: e.x * this.w, y: e.y * this.h, handId: e.handId, source: e.source });
      else this.queue.push({ type: e.type, x: e.x * this.w, y: e.y * this.h, handId: e.handId });
    }
  }

  /** Hands are stale if no frame was processed recently (camera stalled). */
  get handsFresh(): boolean {
    return performance.now() - this.lastHandsT < 700;
  }

  /** Drain queued events (each frame). */
  drain(): InputEvent[] {
    this.out.length = 0;
    for (const e of this.queue) this.out.push(e);
    this.queue.length = 0;
    return this.out;
  }

  get mouseActive(): boolean {
    return this.mouseMode || performance.now() - this.lastMouseMove < 2500;
  }

  aims(): Aim[] {
    const res: Aim[] = [];
    if (!this.mouseMode && this.handsFresh) {
      for (const h of this.hands) {
        if (!h.gun) continue;
        res.push({ handId: h.id, x: h.aim.x * this.w, y: h.aim.y * this.h, rawX: h.aimRaw.x * this.w, rawY: h.aimRaw.y * this.h, mouse: false });
      }
    }
    if (res.length === 0 && this.mouseActive && this.mouseX >= 0) {
      res.push({ handId: -1, x: this.mouseX, y: this.mouseY, rawX: this.mouseX, rawY: this.mouseY, mouse: true });
    }
    return res;
  }

  /** Pinch state of every visible hand; a pinch grabs at the hand's crosshair. */
  pinches(): PinchInput[] {
    if (this.mouseMode || !this.handsFresh) return [];
    return this.hands
      .map((h) => ({ handId: h.id, x: h.pinchCursor.x * this.w, y: h.pinchCursor.y * this.h, active: h.pinch }));
  }
}
