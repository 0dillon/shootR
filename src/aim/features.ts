// Aim and flick features from the rigid palm, so finger pose never matters.
//
// Aim and the main flick signal use the 2D IMAGE landmarks: MediaPipe's
// on-screen x/y are far steadier than its 3D depth, which is worst exactly
// when the hand points at the camera. The aim point is the knuckle centre
// (index, middle and ring MCPs) in the image, like a mouse cursor. The flick
// signal is how far the knuckles sit above the wrist in the image, divided by
// the palm width so it doesn't change with distance: moving the whole hand
// doesn't change it, tipping the hand up at the wrist does.
//
// The 3D palm ray (yaw / pitch / elevation) is kept for the debug overlay only.

import { LM } from '../tracking/types';
import { FEAT_PITCH, FEAT_TIPX, FEAT_TIPY, FEAT_YAW } from './calibration';

const RAD2DEG = 180 / Math.PI;
/** Camera image aspect fallback (1280x720): converts normalized x into height units. */
const DEFAULT_ASPECT = 16 / 9;
/** Typical (wrist -> knuckle centre) / (index MCP -> pinky MCP) length ratio. */
const PALM_RATIO = 1.35;

/** Mean of the index, middle and ring knuckles (component k). */
function knuckle(lm: Float32Array, k: number): number {
  return (lm[LM.INDEX_MCP * 3 + k] + lm[LM.MIDDLE_MCP * 3 + k] + lm[LM.RING_MCP * 3 + k]) / 3;
}

function palmRay(world: Float32Array): [number, number, number] {
  return [
    knuckle(world, 0) - world[LM.WRIST * 3],
    knuckle(world, 1) - world[LM.WRIST * 3 + 1],
    knuckle(world, 2) - world[LM.WRIST * 3 + 2],
  ];
}

export function computeAimFeatures(world: Float32Array, image: Float32Array, out: Float64Array, mirror = true): void {
  const [dx, dy, dz] = palmRay(world);
  // Mirrored "selfie" frame: + yaw = right on screen, + pitch = up; 0,0 = pointing at the camera.
  // Floor forward depth so holding the palm near vertical (~90 deg) doesn't wrap yaw to +/-180 deg.
  const forwardZ = dz <= 0 ? Math.max(-dz, 0.018) : 0.018;
  out[FEAT_YAW] = Math.atan2(mirror ? -dx : dx, forwardZ) * RAD2DEG;
  out[FEAT_PITCH] = Math.atan2(-dy, Math.sqrt(dx * dx + dz * dz)) * RAD2DEG;
  const kx = knuckle(image, 0);
  out[FEAT_TIPX] = mirror ? 1 - kx : kx;
  out[FEAT_TIPY] = knuckle(image, 1);
}

/**
 * Elevation of the palm ray in degrees in the vertical sagittal plane,
 * continuous through vertical (0 = pointing at camera, 90 = straight up, >90 = tipped back).
 */
export function computeElevation(world: Float32Array): number {
  const [, dy, dz] = palmRay(world);
  return Math.atan2(-dy, -dz) * RAD2DEG;
}

/**
 * Elevation of the index finger ray (INDEX_MCP -> INDEX_TIP) in degrees,
 * so finger-only recoil flicks fire even when the palm stays steady.
 */
export function computeFingerElevation(world: Float32Array): number {
  const dy = world[LM.INDEX_TIP * 3 + 1] - world[LM.INDEX_MCP * 3 + 1];
  const dz = world[LM.INDEX_TIP * 3 + 2] - world[LM.INDEX_MCP * 3 + 2];
  return Math.atan2(-dy, -dz) * RAD2DEG;
}

/** Index MCP -> pinky MCP distance in the image, in image-height units. */
function palmWidthImage(image: Float32Array, aspect = DEFAULT_ASPECT): number {
  const dx = (image[LM.INDEX_MCP * 3] - image[LM.PINKY_MCP * 3]) * aspect;
  const dy = image[LM.INDEX_MCP * 3 + 1] - image[LM.PINKY_MCP * 3 + 1];
  return Math.max(0.01, Math.hypot(dx, dy));
}

/**
 * Hand lift from the 2D image, in degree-equivalents: how far the knuckle
 * centre sits above the wrist, ÷ palm width, converted to the wrist angle that
 * would produce it (0 = pointing at the camera, rising as the hand tips up).
 * Uses smooth asin so flicks from angled desk postures (35–70°) are not
 * compressed away by sin(θ), while staying bounded near vertical (90°).
 */
export function computeLift(image: Float32Array, aspect = DEFAULT_ASPECT): number {
  const up = image[LM.WRIST * 3 + 1] - knuckle(image, 1);
  return (up / palmWidthImage(image, aspect) / PALM_RATIO) * RAD2DEG;
}

/** Same as computeLift, for the index finger (tip above its knuckle): finger-only recoil. */
export function computeFingerLift(image: Float32Array, aspect = DEFAULT_ASPECT): number {
  const up = image[LM.INDEX_MCP * 3 + 1] - image[LM.INDEX_TIP * 3 + 1];
  return (up / palmWidthImage(image, aspect) / PALM_RATIO) * RAD2DEG;
}

/**
 * Finger-gun thumb-hammer signal in degree-equivalents: increases sharply when
 * the thumb tip drops toward the index PIP/MCP (classic finger-gun trigger pull).
 * Uses 2D image distance normalized by palm width so it is invariant to depth
 * noise and hand translation.
 */
export function computeThumbHammer(image: Float32Array, aspect = DEFAULT_ASPECT): number {
  const dx = (image[LM.THUMB_TIP * 3] - image[LM.INDEX_PIP * 3]) * aspect;
  const dy = image[LM.THUMB_TIP * 3 + 1] - image[LM.INDEX_PIP * 3 + 1];
  const dNorm = Math.hypot(dx, dy) / palmWidthImage(image, aspect);
  return -dNorm * RAD2DEG;
}

/** 2D image thumb-tip to index-tip distance ÷ palm width (immune to MediaPipe 3D depth separation). */
export function computePinchDist2D(image: Float32Array, aspect = DEFAULT_ASPECT): number {
  const dx = (image[LM.THUMB_TIP * 3] - image[LM.INDEX_TIP * 3]) * aspect;
  const dy = image[LM.THUMB_TIP * 3 + 1] - image[LM.INDEX_TIP * 3 + 1];
  return Math.hypot(dx, dy) / palmWidthImage(image, aspect);
}
