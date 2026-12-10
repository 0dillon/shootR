// Synthetic hand-landmark generator: builds anatomically plausible 3D hands
// from joint angles and an orientation, for unit tests and offline demos.

import type { FrameInput, HandFrame, Handedness } from '../tracking/types';
import { LM_FLOATS } from '../tracking/types';

type V3 = [number, number, number];

export interface FingerAngles {
  mcp: number;
  pip: number;
  dip: number;
}

export type ThumbMode = 'up' | 'tucked' | 'hammer' | 'pinch';

export interface SynthHand {
  handed?: Handedness;
  /** index, middle, ring, pinky */
  fingers: [FingerAngles, FingerAngles, FingerAngles, FingerAngles];
  thumb: ThumbMode;
  /** Pointing direction of the hand's "forward" axis (mirrored-view degrees). */
  yaw: number;
  pitch: number;
  /** Wrist position in the image (normalized). */
  imgX: number;
  imgY: number;
  /** Gaussian noise sigma on world landmarks (meters). */
  noise?: number;
}

const STRAIGHT: FingerAngles = { mcp: 0, pip: 4, dip: 3 };
const CURLED: FingerAngles = { mcp: 75, pip: 100, dip: 55 };
const BENT: FingerAngles = { mcp: 30, pip: 45, dip: 25 };

export const POSES = {
  /** Two-finger gun: index + middle out, ring + pinky curled (default). */
  gun: (): SynthHand['fingers'] => [STRAIGHT, STRAIGHT, CURLED, CURLED],
  /** Index-only gun. */
  gun1: (): SynthHand['fingers'] => [STRAIGHT, CURLED, CURLED, CURLED],
  open: (): SynthHand['fingers'] => [STRAIGHT, STRAIGHT, STRAIGHT, STRAIGHT],
  fist: (): SynthHand['fingers'] => [CURLED, CURLED, CURLED, CURLED],
  /** OK-style pinch: index bent to meet thumb, others relaxed. */
  pinch: (): SynthHand['fingers'] => [BENT, { mcp: 20, pip: 25, dip: 10 }, { mcp: 25, pip: 30, dip: 10 }, { mcp: 30, pip: 30, dip: 10 }],
};

// Local hand frame: x = side (toward thumb), y = forward (finger direction), z = palm normal (curl direction).
const MCPS: V3[] = [[0.022, 0.085, 0], [0, 0.088, 0], [-0.019, 0.082, 0], [-0.036, 0.072, 0]];
const LENGTHS: Array<[number, number, number]> = [[0.04, 0.024, 0.02], [0.044, 0.027, 0.021], [0.041, 0.026, 0.02], [0.032, 0.02, 0.018]];
const DEG = Math.PI / 180;

const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function fingerChain(mcp: V3, len: [number, number, number], a: FingerAngles): V3[] {
  const pts: V3[] = [mcp];
  let theta = 0;
  let p = mcp;
  const flex = [a.mcp, a.pip, a.dip];
  for (let i = 0; i < 3; i++) {
    theta += flex[i] * DEG;
    p = add(p, [0, Math.cos(theta), Math.sin(theta)], len[i]);
    pts.push(p);
  }
  return pts;
}

/** Mulberry32 seeded PRNG + Box-Muller gaussian. */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  const uni = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    const u = Math.max(1e-12, uni());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * uni());
  };
}

export function buildHand(spec: SynthHand, rng?: () => number): HandFrame {
  const local: V3[] = new Array(21);
  local[0] = [0, 0, 0];
  const chains = spec.fingers.map((a, i) => fingerChain(MCPS[i], LENGTHS[i], a));
  chains.forEach((c, i) => c.forEach((p, j) => (local[5 + i * 4 + j] = p)));

  // Thumb.
  const cmc: V3 = [0.02, 0.022, 0.005];
  const tmcp: V3 = [0.038, 0.045, 0.01];
  local[1] = cmc;
  local[2] = tmcp;
  if (spec.thumb === 'up') {
    const d = norm([0.75, 0.62, -0.15]);
    local[3] = add(tmcp, d, 0.032);
    local[4] = add(local[3], d, 0.026);
  } else {
    let tip: V3;
    // MediaPipe's tip points sit ~15 mm apart even when thumb and index pads touch.
    if (spec.thumb === 'pinch') tip = add(local[8], [0.012, 0, 0.009]);
    else if (spec.thumb === 'hammer') tip = add(local[6], [0.014, -0.004, 0.01]);
    else tip = [0.005, 0.05, 0.035]; // tucked across palm
    const ip: V3 = [(tmcp[0] + tip[0]) / 2 + 0.008, (tmcp[1] + tip[1]) / 2, (tmcp[2] + tip[2]) / 2 + 0.006];
    local[3] = ip;
    local[4] = tip;
  }

  // Orientation: forward f from yaw/pitch (mirrored selfie frame: 0,0 = at the camera).
  const Y = spec.yaw * DEG;
  const P = spec.pitch * DEG;
  const f: V3 = [-Math.sin(Y) * Math.cos(P), -Math.sin(P), -Math.cos(Y) * Math.cos(P)];
  let side = cross([0, -1, 0], f);
  if (Math.hypot(...side) < 1e-6) side = [1, 0, 0];
  side = norm(side);
  const n = norm(cross(side, f));

  const world = new Float32Array(LM_FLOATS);
  const image = new Float32Array(LM_FLOATS);
  const c: V3 = [0, 0, 0];
  const pts: V3[] = local.map((p) => {
    const w: V3 = [
      p[0] * side[0] + p[1] * f[0] + p[2] * n[0],
      p[0] * side[1] + p[1] * f[1] + p[2] * n[1],
      p[0] * side[2] + p[1] * f[2] + p[2] * n[2],
    ];
    c[0] += w[0] / 21;
    c[1] += w[1] / 21;
    c[2] += w[2] / 21;
    return w;
  });
  const sigma = spec.noise ?? 0;
  pts.forEach((w, i) => {
    for (let k = 0; k < 3; k++) {
      const noise = sigma && rng ? rng() * sigma : 0;
      world[i * 3 + k] = w[k] - c[k] + noise;
    }
    const wx = pts[i][0] - pts[0][0];
    const wy = pts[i][1] - pts[0][1];
    // Image jitter: equal in pixels on both axes (so larger in normalized y on 16:9),
    // ~3% of the palm width at noise = 2.5 mm, roughly what a webcam gives at 60 cm.
    const nx = sigma && rng ? rng() * sigma * 1.6 : 0;
    const ny = sigma && rng ? rng() * sigma * 1.6 * (16 / 9) : 0;
    image[i * 3] = spec.imgX + wx * 2.2 + nx;
    image[i * 3 + 1] = spec.imgY + wy * 2.2 * (16 / 9) + ny;
    image[i * 3 + 2] = pts[i][2] - pts[0][2];
  });
  return { handed: spec.handed ?? 'Right', score: 0.98, world, image };
}

export function frame(t: number, ...hands: SynthHand[]): FrameInput;
export function frame(t: number, ...hands: HandFrame[]): FrameInput;
export function frame(t: number, ...hands: Array<SynthHand | HandFrame>): FrameInput {
  return { t, hands: hands.map((h) => ('world' in h ? h : buildHand(h))) };
}

export function gunHand(over: Partial<SynthHand> = {}): SynthHand {
  return { fingers: POSES.gun(), thumb: 'up', yaw: 0, pitch: 0, imgX: 0.5, imgY: 0.7, ...over };
}

/** Pitch offset (deg) of a recoil flick at time dt (ms) after it starts. */
export function flickProfile(dt: number, amp = 35, riseMs = 90, holdMs = 80, fallMs = 220): number {
  if (dt < 0) return 0;
  if (dt < riseMs) return amp * 0.5 * (1 - Math.cos((Math.PI * dt) / riseMs));
  if (dt < riseMs + holdMs) return amp;
  const d = dt - riseMs - holdMs;
  if (d < fallMs) return amp * 0.5 * (1 + Math.cos((Math.PI * d) / fallMs));
  return 0;
}
