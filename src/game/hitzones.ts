// Coordinate conversion between screen pixels and normalized video frame
// coordinates (handling object-fit: cover cropping and mirroring), and
// head/body hit classification against a detected face box.

import type { FaceBox } from '../tracking/types';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Screen point -> normalized (u,v) in the source video frame. Returns null if outside the visible video. */
export function screenToVideoUV(sx: number, sy: number, el: Rect, vw: number, vh: number, mirrored: boolean): { u: number; v: number } | null {
  if (vw <= 0 || vh <= 0) return null;
  const scale = Math.max(el.w / vw, el.h / vh); // cover
  const dw = vw * scale;
  const dh = vh * scale;
  const ox = el.x + (el.w - dw) / 2;
  const oy = el.y + (el.h - dh) / 2;
  if (sx < el.x || sx > el.x + el.w || sy < el.y || sy > el.y + el.h) return null;
  let u = (sx - ox) / dw;
  const v = (sy - oy) / dh;
  if (mirrored) u = 1 - u;
  return { u, v };
}

/** Normalized (u,v) in the source frame -> screen point (may be outside el if cropped). */
export function videoUVToScreen(u: number, v: number, el: Rect, vw: number, vh: number, mirrored: boolean): { x: number; y: number } {
  const scale = Math.max(el.w / vw, el.h / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const ox = el.x + (el.w - dw) / 2;
  const oy = el.y + (el.h - dh) / 2;
  return { x: ox + (mirrored ? 1 - u : u) * dw, y: oy + v * dh };
}

export type HitZone = 'head' | 'body' | 'miss';
export const DAMAGE: Record<HitZone, number> = { head: 34, body: 15, miss: 0 };
export const FACE_MISSING_BODY_MS = 1500;

export interface Zones {
  head: Rect;
  body: Rect;
}

/**
 * Head = face box widened and extended upward (BlazeFace boxes stop at the brow).
 * Body = torso-sized box below the head, clipped to the frame.
 * Coordinates are normalized; `aspect` = frame width / height, used to keep
 * body proportions sensible in normalized space.
 */
export function zonesFromFace(f: FaceBox): Zones {
  const hw = f.w * 1.3;
  const hx = f.x + f.w / 2 - hw / 2;
  const hy = f.y - f.h * 0.35;
  const hh = f.h * 1.45;
  const bw = f.w * 3.0;
  const bx = f.x + f.w / 2 - bw / 2;
  const by = hy + hh;
  const bh = Math.max(0, Math.min(1, by + f.h * 4) - by);
  return { head: { x: hx, y: hy, w: hw, h: hh }, body: { x: bx, y: by, w: bw, h: bh } };
}

const inRect = (u: number, v: number, r: Rect) => u >= r.x && u <= r.x + r.w && v >= r.y && v <= r.y + r.h;

export function classifyHit(u: number, v: number, face: FaceBox | null, faceMissingMs: number): HitZone {
  // Anti-hiding: no face visible for too long -> every shot is a body hit.
  if (!face || faceMissingMs > FACE_MISSING_BODY_MS) return faceMissingMs > FACE_MISSING_BODY_MS ? 'body' : 'miss';
  const z = zonesFromFace(face);
  if (inRect(u, v, z.head)) return 'head';
  if (inRect(u, v, z.body)) return 'body';
  return 'miss';
}
