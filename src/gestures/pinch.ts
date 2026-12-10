// Pinch (reload) detector. Uses the thumb-tip to index-tip world distance
// normalized by hand size (wrist -> middle MCP), so it is independent of
// distance to the camera, with hysteresis.

import type { Config } from '../config';

export class PinchDetector {
  active = false;
  startT = 0;
  heldMs = 0;
  justStarted = false;
  justHeld = false;
  justEnded = false;
  private holdEmitted = false;
  private run = 0;

  reset(): void {
    this.active = false;
    this.run = 0;
    this.heldMs = 0;
    this.holdEmitted = false;
    this.justStarted = this.justHeld = this.justEnded = false;
  }

  /** @param allowed false blocks pinches from starting or continuing. */
  update(t: number, dNorm: number, allowed: boolean, cfg: Config): void {
    this.justStarted = this.justHeld = this.justEnded = false;
    if (!this.active) {
      if (allowed && dNorm < cfg.pinchEnter) {
        if (++this.run >= cfg.pinchEnterFrames) {
          this.active = true;
          this.startT = t;
          this.heldMs = 0;
          this.holdEmitted = false;
          this.justStarted = true;
          this.run = 0;
        }
      } else this.run = 0;
      return;
    }
    if (!allowed || dNorm > cfg.pinchExit) {
      this.active = false;
      this.justEnded = true;
      this.heldMs = 0;
      return;
    }
    this.heldMs = t - this.startT;
    if (!this.holdEmitted && this.heldMs >= cfg.pinchHoldMs) {
      this.holdEmitted = true;
      this.justHeld = true;
    }
  }
}
