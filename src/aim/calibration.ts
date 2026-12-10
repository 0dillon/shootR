// Per-user aim calibration: maps aim features
//   [palm yaw, palm pitch, knuckle x, knuckle y]
// Only the image position (knuckle x, y) is used by the fit: the 3D palm
// direction depends on MediaPipe's depth estimate, which is too noisy when
// pointing at the camera. Yaw/pitch stay in the feature vector for debugging.
// to normalized screen coordinates using ridge-regularized least squares.
//
// With few calibration points (5) a separable affine model is used
// (x <- [1, yaw, tipX], y <- [1, pitch, tipY]) so the fit is over-determined
// and its residual is meaningful. With >= 8 points a full affine model on all
// four features is used. Error is reported as leave-one-out (LOO) prediction
// error in pixels, which is a fair estimate of real aiming error.

import { safeGet, safeSet } from '../config';
import { ridge } from './linalg';

export const FEAT_YAW = 0;
export const FEAT_PITCH = 1;
export const FEAT_TIPX = 2;
export const FEAT_TIPY = 3;
export const NUM_FEATURES = 4;

export interface CalPoint {
  /** Target position, normalized screen coordinates (0..1). */
  tx: number;
  ty: number;
  /** Median aim features collected while holding on the target. */
  feat: number[];
}

export type ModelKind = 'separable' | 'full';

export interface CalModel {
  version: 1;
  kind: ModelKind;
  mean: number[];
  std: number[];
  wx: number[];
  wy: number[];
  points: CalPoint[];
  /** LOO error per point, in px at the screen size used during calibration. */
  looPx: number[];
  screenW: number;
  screenH: number;
  createdAt: number;
}

const LAMBDA = 0.05;
const X_FEATS: Record<ModelKind, number[]> = { separable: [FEAT_TIPX], full: [FEAT_TIPX, FEAT_TIPY] };
const Y_FEATS: Record<ModelKind, number[]> = { separable: [FEAT_TIPY], full: [FEAT_TIPX, FEAT_TIPY] };

const MIN_STD = [4.0, 4.0, 0.03, 0.03];

function stats(points: CalPoint[]): { mean: number[]; std: number[] } {
  const mean = new Array<number>(NUM_FEATURES).fill(0);
  const std = new Array<number>(NUM_FEATURES).fill(0);
  for (const p of points) for (let i = 0; i < NUM_FEATURES; i++) mean[i] += p.feat[i] / points.length;
  for (const p of points) for (let i = 0; i < NUM_FEATURES; i++) std[i] += (p.feat[i] - mean[i]) ** 2 / points.length;
  for (let i = 0; i < NUM_FEATURES; i++) std[i] = Math.max(MIN_STD[i], Math.sqrt(std[i]));
  return { mean, std };
}

function row(feat: ArrayLike<number>, idx: number[], mean: number[], std: number[]): number[] {
  return [1, ...idx.map((i) => (feat[i] - mean[i]) / std[i])];
}

function dot(w: number[], r: number[]): number {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += w[i] * r[i];
  return s;
}

export function chooseKind(n: number): ModelKind {
  return n >= 8 ? 'full' : 'separable';
}

interface Fit {
  kind: ModelKind;
  mean: number[];
  std: number[];
  wx: number[];
  wy: number[];
}

function fitRaw(points: CalPoint[], kind: ModelKind): Fit {
  const { mean, std } = stats(points);
  const xi = X_FEATS[kind];
  const yi = Y_FEATS[kind];
  const wx = ridge(points.map((p) => row(p.feat, xi, mean, std)), points.map((p) => p.tx), LAMBDA);
  const wy = ridge(points.map((p) => row(p.feat, yi, mean, std)), points.map((p) => p.ty), LAMBDA);
  return { kind, mean, std, wx, wy };
}

function predictFit(f: Fit, feat: ArrayLike<number>, out: { x: number; y: number }): void {
  out.x = dot(f.wx, row(feat, X_FEATS[f.kind], f.mean, f.std));
  out.y = dot(f.wy, row(feat, Y_FEATS[f.kind], f.mean, f.std));
}

/** Leave-one-out error (px) for each point. */
export function looErrors(points: CalPoint[], screenW: number, screenH: number, kind = chooseKind(points.length)): number[] {
  const out = { x: 0, y: 0 };
  return points.map((p, i) => {
    const rest = points.filter((_, j) => j !== i);
    const f = fitRaw(rest, kind);
    predictFit(f, p.feat, out);
    return Math.hypot((out.x - p.tx) * screenW, (out.y - p.ty) * screenH);
  });
}

export function fitCalibration(points: CalPoint[], screenW: number, screenH: number): CalModel {
  if (points.length < 4) throw new Error('need at least 4 calibration points');
  const kind = chooseKind(points.length);
  const f = fitRaw(points, kind);
  return {
    version: 1,
    ...f,
    points: points.map((p) => ({ tx: p.tx, ty: p.ty, feat: [...p.feat] })),
    looPx: looErrors(points, screenW, screenH, kind),
    screenW,
    screenH,
    createdAt: Date.now(),
  };
}

/** Maps features to normalized screen coords. Falls back to exact camera cover projection when uncalibrated. */
export class AimMapper {
  model: CalModel | null = null;
  /** Uncalibrated scale factors (matching <video id="cam"> object-fit: cover, or 1.15x fallback). */
  coverScaleX = 1.15;
  coverScaleY = 1.15;
  private tmpRow = new Float64Array(5);

  /** Match the full-screen object-fit: cover video crop so uncalibrated aim sits directly on the finger. */
  setCoverScale(videoW: number, videoH: number, screenW: number, screenH: number): void {
    if (videoW <= 0 || videoH <= 0 || screenW <= 0 || screenH <= 0) return;
    const va = videoW / videoH;
    const sa = screenW / screenH;
    if (va > sa) {
      this.coverScaleX = va / sa;
      this.coverScaleY = 1;
    } else {
      this.coverScaleX = 1;
      this.coverScaleY = sa / va;
    }
  }

  map(feat: Float64Array, out: { x: number; y: number }): void {
    const m = this.model;
    if (!m) {
      out.x = 0.5 + (feat[FEAT_TIPX] - 0.5) * this.coverScaleX;
      out.y = 0.5 + (feat[FEAT_TIPY] - 0.5) * this.coverScaleY;
    } else {
      out.x = this.eval(m.wx, X_FEATS[m.kind], m, feat);
      out.y = this.eval(m.wy, Y_FEATS[m.kind], m, feat);
    }
    out.x = Math.min(0.985, Math.max(0.015, out.x));
    out.y = Math.min(0.985, Math.max(0.015, out.y));
  }

  private eval(w: number[], idx: number[], m: CalModel, feat: Float64Array): number {
    const r = this.tmpRow;
    r[0] = 1;
    for (let i = 0; i < idx.length; i++) r[i + 1] = (feat[idx[i]] - m.mean[idx[i]]) / m.std[idx[i]];
    let s = 0;
    for (let i = 0; i < w.length; i++) s += w[i] * r[i];
    return s;
  }
}

// v7: exact cover-aligned index-fingertip fit.
const CAL_KEY = 'shootr.aimcal.v7';

export function saveCalibration(m: CalModel | null): void {
  safeSet(CAL_KEY, m ? JSON.stringify(m) : null);
}

export function loadCalibration(): CalModel | null {
  const raw = safeGet(CAL_KEY);
  if (!raw) return null;
  try {
    const m = JSON.parse(raw) as CalModel;
    if (m.version !== 1 || !Array.isArray(m.wx) || !Array.isArray(m.wy)) return null;
    return m;
  } catch {
    return null;
  }
}

/** Calibration target layout (normalized screen coords). */
export function calibrationTargets(count: 5 | 9): Array<[number, number]> {
  const m = 0.1;
  const five: Array<[number, number]> = [[0.5, 0.5], [m, m], [1 - m, m], [1 - m, 1 - m], [m, 1 - m]];
  if (count === 5) return five;
  return [...five, [0.5, m], [1 - m, 0.5], [0.5, 1 - m], [m, 0.5]];
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
