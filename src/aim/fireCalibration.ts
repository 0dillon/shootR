// Fire (flick) calibration maths. Pure functions so they can be unit-tested.
//
// 1. 3 s of steady aiming -> distribution of |pitch velocity| = noise floor.
// 2. 3 practice flicks -> peak upward velocity + pitch rise of each.
// Threshold = 60% of median peak, but never below 3x the noise p99 (or a floor).

import { median } from './calibration';

export interface FlickPeak {
  peakVel: number;
  riseDeg: number;
  t: number;
}

/** Online detector that segments upward motions and records their peaks. */
export class FlickPeakDetector {
  readonly peaks: FlickPeak[] = [];
  private inMotion = false;
  private peak = 0;
  private startPitch = 0;
  private maxPitch = 0;
  private lastPitch = 0;
  private peakT = 0;

  constructor(private startVel = 120, private endVel = 30) {}

  reset(): void {
    this.peaks.length = 0;
    this.inMotion = false;
  }

  /** Returns a peak when an upward motion finishes. */
  update(t: number, pitch: number, vel: number): FlickPeak | null {
    let done: FlickPeak | null = null;
    if (!this.inMotion) {
      if (vel > this.startVel) {
        this.inMotion = true;
        this.peak = vel;
        this.peakT = t;
        this.startPitch = this.lastPitch;
        this.maxPitch = pitch;
      }
    } else {
      if (vel > this.peak) {
        this.peak = vel;
        this.peakT = t;
      }
      if (pitch > this.maxPitch) this.maxPitch = pitch;
      if (vel < this.endVel) {
        this.inMotion = false;
        done = { peakVel: this.peak, riseDeg: this.maxPitch - this.startPitch, t: this.peakT };
        this.peaks.push(done);
      }
    }
    this.lastPitch = pitch;
    return done;
  }
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))));
  return s[idx];
}

export interface FireCalResult {
  flickVelDegS: number;
  flickMinAngleDeg: number;
  noiseP99: number;
  medianPeak: number;
  medianRise: number;
  /** True if the 60% threshold had to be raised to clear the noise floor. */
  raisedForNoise: boolean;
  /** True if flicks are too weak relative to noise to be reliable. */
  unreliable: boolean;
}

export const MIN_FLICK_THRESHOLD = 120;

export function computeFireThresholds(peaks: FlickPeak[], steadyAbsVel: number[]): FireCalResult {
  const noiseP99 = percentile(steadyAbsVel.map(Math.abs), 99);
  const medianPeak = median(peaks.map((p) => p.peakVel));
  const medianRise = median(peaks.map((p) => p.riseDeg));
  const base = 0.6 * medianPeak;
  const floor = Math.max(MIN_FLICK_THRESHOLD, noiseP99 * 3);
  const flickVelDegS = Math.round(Math.max(base, floor));
  const flickMinAngleDeg = Math.round(Math.min(25, Math.max(8, medianRise * 0.45)));
  return {
    flickVelDegS,
    flickMinAngleDeg,
    noiseP99,
    medianPeak,
    medianRise,
    raisedForNoise: base < floor,
    unreliable: medianPeak < floor * 1.15,
  };
}
