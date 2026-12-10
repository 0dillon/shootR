// Landmark recorder + replay. Recordings are JSON so they can be fed through
// the gesture pipeline in unit tests or replayed live in the app.

import type { FrameInput, Handedness } from '../tracking/types';

export interface RecordedHand {
  h: Handedness;
  s: number;
  w: number[];
  i: number[];
}
export interface RecordedFrame {
  t: number;
  hands: RecordedHand[];
}
/** Gesture events logged alongside the landmarks (which detector fired, pinches). */
export interface RecordedEvent {
  t: number;
  type: string;
  source?: string;
  handId?: number;
}
export interface Recording {
  format: 'shootr-landmarks';
  version: 1;
  createdAt: string;
  note?: string;
  /** Config at capture time, so a recording can be replayed with the same thresholds. */
  config?: Record<string, unknown>;
  events?: RecordedEvent[];
  frames: RecordedFrame[];
}

const round = (v: number) => Math.round(v * 1e5) / 1e5;

/**
 * Always-on recorder: keeps the last `keepMs` of landmarks and gesture events,
 * so right after something goes wrong one keypress saves exactly that moment.
 */
export class RollingRecorder {
  private frames: RecordedFrame[] = [];
  private events: RecordedEvent[] = [];

  constructor(public keepMs = 15_000) {}

  push(f: FrameInput, events: ReadonlyArray<{ t: number; type: string; source?: string; handId?: number }> = []): void {
    this.frames.push({
      t: round(f.t),
      hands: f.hands.map((h) => ({ h: h.handed, s: round(h.score), w: Array.from(h.world, round), i: Array.from(h.image, round) })),
    });
    for (const e of events) this.events.push({ t: round(e.t), type: e.type, source: e.source, handId: e.handId });
    const tMin = f.t - this.keepMs;
    // Time going backwards (replay -> live) starts a fresh buffer.
    if (this.frames.length > 1 && this.frames[this.frames.length - 2].t > f.t) {
      this.frames.splice(0, this.frames.length - 1);
      this.events.length = 0;
    }
    let k = 0;
    while (k < this.frames.length && this.frames[k].t < tMin) k++;
    if (k) this.frames.splice(0, k);
    k = 0;
    while (k < this.events.length && this.events[k].t < tMin) k++;
    if (k) this.events.splice(0, k);
  }

  get seconds(): number {
    const n = this.frames.length;
    return n > 1 ? (this.frames[n - 1].t - this.frames[0].t) / 1000 : 0;
  }

  snapshot(note?: string, config?: Record<string, unknown>): Recording | null {
    if (this.frames.length === 0) return null;
    return {
      format: 'shootr-landmarks',
      version: 1,
      createdAt: new Date().toISOString(),
      note,
      config,
      events: this.events.map((e) => ({ ...e })),
      frames: this.frames.map((f) => ({ t: f.t, hands: f.hands })),
    };
  }

  clear(): void {
    this.frames.length = 0;
    this.events.length = 0;
  }
}

export function parseRecording(json: string | unknown): FrameInput[] {
  const r = (typeof json === 'string' ? JSON.parse(json) : json) as Recording;
  if (r?.format !== 'shootr-landmarks' || !Array.isArray(r.frames)) throw new Error('Not a Shootr landmark recording');
  return r.frames.map((f) => ({
    t: f.t,
    hands: f.hands.map((h) => ({
      handed: h.h,
      score: h.s,
      world: Float32Array.from(h.w),
      image: Float32Array.from(h.i),
    })),
  }));
}

export function downloadJson(obj: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Plays recorded frames in real time, re-timestamped to be monotonic after live frames. */
export class ReplayPlayer {
  private timer = 0;
  active = false;
  onDone: (() => void) | null = null;

  play(frames: FrameInput[], sink: (f: FrameInput) => void, loop = false): void {
    this.stop();
    if (frames.length === 0) return;
    this.active = true;
    const t0 = frames[0].t;
    const wall0 = performance.now();
    let i = 0;
    let offset = 0;
    const tick = () => {
      if (!this.active) return;
      const now = performance.now() - wall0;
      while (i < frames.length && frames[i].t - t0 + offset <= now) {
        const f = frames[i];
        sink({ t: wall0 + f.t - t0 + offset, hands: f.hands });
        i++;
      }
      if (i >= frames.length) {
        if (loop) {
          offset += frames[frames.length - 1].t - t0 + 33;
          i = 0;
        } else {
          this.stop();
          this.onDone?.();
          return;
        }
      }
      this.timer = window.setTimeout(tick, 4);
    };
    tick();
  }

  stop(): void {
    this.active = false;
    clearTimeout(this.timer);
  }
}
