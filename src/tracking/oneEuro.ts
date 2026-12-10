// One Euro filter (Casiez et al., 2012): an adaptive low-pass whose cutoff
// rises with signal speed, giving low jitter when still and low lag when moving.

function alpha(cutoffHz: number, dtSec: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dtSec);
}

export interface EuroParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

export class OneEuroFilter {
  private x = 0;
  private dx = 0;
  private lastT = -1;
  private init = false;

  reset(): void {
    this.init = false;
    this.lastT = -1;
    this.dx = 0;
  }

  /** @param tMs timestamp in ms */
  filter(value: number, tMs: number, p: EuroParams): number {
    if (!this.init) {
      this.init = true;
      this.x = value;
      this.dx = 0;
      this.lastT = tMs;
      return value;
    }
    const dt = Math.max(1e-4, (tMs - this.lastT) / 1000);
    this.lastT = tMs;
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(p.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = p.minCutoff + p.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

/** 2D One Euro filter sharing a single speed estimate (magnitude of velocity). */
export class OneEuro2D {
  x = 0;
  y = 0;
  private dx = 0;
  private dy = 0;
  private lastT = -1;
  private init = false;

  get initialized(): boolean {
    return this.init;
  }

  reset(): void {
    this.init = false;
    this.dx = this.dy = 0;
  }

  filter(vx: number, vy: number, tMs: number, p: EuroParams, speedFloor = 0): void {
    if (!this.init) {
      this.init = true;
      this.x = vx;
      this.y = vy;
      this.dx = this.dy = 0;
      this.lastT = tMs;
      return;
    }
    const dt = Math.max(1e-4, (tMs - this.lastT) / 1000);
    this.lastT = tMs;
    const ad = alpha(p.dCutoff, dt);
    this.dx += ad * ((vx - this.x) / dt - this.dx);
    this.dy += ad * ((vy - this.y) / dt - this.dy);
    const speed = Math.max(0, Math.hypot(this.dx, this.dy) - speedFloor);
    const a = alpha(p.minCutoff + p.beta * speed, dt);
    this.x += a * (vx - this.x);
    this.y += a * (vy - this.y);
  }
}
