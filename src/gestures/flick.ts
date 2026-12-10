// Recoil-flick fire detector.
//
// Tracks index-finger pitch over a ring buffer (timestamps from video frames).
// Fires when upward angular velocity exceeds a threshold AND the pitch rise in
// the window exceeds a minimum angle. The shot uses the smoothed aim from the
// moment the motion began (found by walking back through the buffer), so the
// recoil itself doesn't throw the shot high. A refractory state then blocks
// re-firing until the hand returns near its pre-flick pitch or time passes,
// and the motion has slowed.

import type { Config } from '../config';
import { SampleRing } from '../tracking/ringBuffer';

const C_PITCH = 0;
const C_VEL = 1;
const C_AX = 2;
const C_AY = 3;

export interface FireResult {
  x: number;
  y: number;
  /** Frame time when the motion started (the aim sample used). */
  startT: number;
  peakVel: number;
}

export class FlickDetector {
  /** ~2s at 60 fps; also used for aim look-back. */
  readonly ring = new SampleRing(128, 4);
  state: 'armed' | 'refractory' = 'armed';
  lastVel = 0;
  private firedAt = 0;
  private rearmedAt = -Infinity;
  private sawSlowAfterFire = false;
  private sawReturnedAfterFire = false;
  private slowAt = -Infinity;
  private prePitch = 0;
  private readonly result: FireResult = { x: 0, y: 0, startT: 0, peakVel: 0 };

  reset(): void {
    this.ring.clear();
    this.state = 'armed';
    this.lastVel = 0;
    this.rearmedAt = -Infinity;
    this.sawSlowAfterFire = false;
    this.sawReturnedAfterFire = false;
    this.slowAt = -Infinity;
  }

  /**
   * Feed one sample. Returns a (reused) FireResult when a flick fires, else null.
   * @param canFire gun pose present and shot interval allows; buffers update regardless
   * @param enabled flick firing mode active
   */
  forceRefractory(t: number, pitch: number): void {
    this.state = 'refractory';
    this.firedAt = t;
    this.sawSlowAfterFire = false;
    this.sawReturnedAfterFire = false;
    this.slowAt = -Infinity;
    this.prePitch = pitch;
  }

  update(t: number, pitch: number, aimX: number, aimY: number, canFire: boolean, enabled: boolean, cfg: Config): FireResult | null {
    const ring = this.ring;
    ring.push(t);
    ring.set(C_PITCH, 0, pitch);
    ring.set(C_AX, 0, aimX);
    ring.set(C_AY, 0, aimY);

    // Velocity over a >=40 ms span (~2-3 frames @60fps, ~2 frames @30fps).
    let vel = 0;
    if (ring.size >= 2) {
      let k = 1;
      while (k < ring.size - 1 && t - ring.timeAt(k) < 40) k++;
      const dt = t - ring.timeAt(k);
      if (dt > 0) vel = ((pitch - ring.get(C_PITCH, k)) / dt) * 1000;
    }
    ring.set(C_VEL, 0, vel);
    this.lastVel = vel;

    if (this.state === 'refractory') {
      const elapsed = t - this.firedAt;
      // Return tolerance must stay strictly smaller than flickMinAngleDeg so a
      // just-fired flick can never count as "returned" on the very next frame.
      const tol = Math.min(cfg.returnTolDeg, cfg.flickMinAngleDeg * 0.5);
      const returned = Math.abs(pitch - this.prePitch) <= tol;
      // Record once the previous flick's upward motion has genuinely stopped (or returned),
      // so low-FPS cameras (15-20 fps) don't stay locked in refractory when the next
      // flick begins on the very frame `minShotIntervalMs` elapses.
      if (elapsed >= 80) {
        if (vel < cfg.rearmVelDegS) {
          this.sawSlowAfterFire = true;
          this.slowAt = t;
        }
        if (returned) this.sawReturnedAfterFire = true;
      }
      if (
        elapsed >= cfg.minShotIntervalMs &&
        (returned || this.sawReturnedAfterFire || elapsed >= cfg.refractoryMs) &&
        (vel < cfg.rearmVelDegS || this.sawSlowAfterFire)
      ) {
        this.state = 'armed';
        this.rearmedAt = vel < cfg.rearmVelDegS ? t : this.slowAt;
      } else {
        return null;
      }
    }
    // Allow slightly past-peak frames (vel > -rearmVelDegS) so low-FPS cameras that
    // straddle the apex of a fast flick still register the shot cleanly.
    if (!enabled || !canFire || vel <= -cfg.rearmVelDegS) return null;

    // Peak velocity (last 100 ms) and pitch rise (flickWindowMs) strictly AFTER
    // the last re-arm so a previous shot's motion can never trigger a double fire.
    const tMin = Math.max(t - cfg.flickWindowMs, this.rearmedAt);
    const tVelMin = Math.max(t - 100, this.rearmedAt);
    let minPitch = pitch;
    let maxVel = vel;
    let maxVelK = 0;
    for (let k = 1; k < ring.size; k++) {
      const tk = ring.timeAt(k);
      if (tk < tMin) break;
      const p = ring.get(C_PITCH, k);
      if (p < minPitch) minPitch = p;
      if (tk >= tVelMin) {
        const v = ring.get(C_VEL, k);
        if (v > maxVel) {
          maxVel = v;
          maxVelK = k;
        }
      }
    }
    if (maxVel < cfg.flickVelDegS || pitch - minPitch < cfg.flickMinAngleDeg) return null;

    // Walk back from the peak-velocity frame to the last sample before the flick began.
    // Bound look-back to 160 ms and scale onset velocity with peak speed so aiming
    // toward a target right before flicking doesn't rewind through the aiming sweep.
    let k = maxVelK;
    let peak = maxVel;
    const tLimit = t - 160;
    const startVel = Math.max(cfg.flickStartVelDegS, maxVel * 0.2);
    while (k < ring.size - 1 && ring.timeAt(k) >= tLimit && ring.get(C_VEL, k) > startVel) {
      const v = ring.get(C_VEL, k);
      if (v > peak) peak = v;
      k++;
    }
    // Velocity at k spans samples k..k+2, so k+1 is safely pre-motion if it exists.
    const ks = Math.min(k + 1, ring.size - 1);

    this.state = 'refractory';
    this.firedAt = t;
    this.sawSlowAfterFire = false;
    this.sawReturnedAfterFire = false;
    this.slowAt = -Infinity;
    this.prePitch = ring.get(C_PITCH, ks);
    const r = this.result;
    r.x = ring.get(C_AX, ks);
    r.y = ring.get(C_AY, ks);
    r.startT = ring.timeAt(ks);
    r.peakVel = peak;
    return r;
  }

  /**
   * Another detector fired for this motion: go refractory too, so one flick
   * can't be counted twice by different signals.
   */
  suppress(t: number): void {
    if (this.ring.size === 0) return;
    this.state = 'refractory';
    this.firedAt = t;
    this.sawSlowAfterFire = false;
    this.sawReturnedAfterFire = false;
    this.slowAt = -Infinity;
    // Mid-motion, so there is no pre-flick value to return to: re-arm on time only.
    this.prePitch = NaN;
  }

  /** Smoothed aim at (or just before) frame time tTarget. */
  aimAt(tTarget: number, out: { x: number; y: number }): void {
    if (this.ring.size === 0) return;
    const k = this.ring.findAtOrBefore(tTarget);
    out.x = this.ring.get(C_AX, k);
    out.y = this.ring.get(C_AY, k);
  }
}
