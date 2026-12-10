// Shared landmark types. Landmarks are stored as flat Float32Array(63):
// [x0,y0,z0, x1,y1,z1, ...] to avoid per-frame object allocation.

export const NUM_LANDMARKS = 21;
export const LM_FLOATS = NUM_LANDMARKS * 3;

export const LM = {
  WRIST: 0,
  THUMB_CMC: 1, THUMB_MCP: 2, THUMB_IP: 3, THUMB_TIP: 4,
  INDEX_MCP: 5, INDEX_PIP: 6, INDEX_DIP: 7, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_DIP: 11, MIDDLE_TIP: 12,
  RING_MCP: 13, RING_PIP: 14, RING_DIP: 15, RING_TIP: 16,
  PINKY_MCP: 17, PINKY_PIP: 18, PINKY_DIP: 19, PINKY_TIP: 20,
} as const;

/** Bone connections for drawing. */
export const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

export type Handedness = 'Left' | 'Right';

export interface HandFrame {
  handed: Handedness;
  score: number;
  /** Metric, hand-centred world landmarks (meters). x right, y down, z away from camera. */
  world: Float32Array;
  /** Normalized image landmarks (0..1, unmirrored camera image). */
  image: Float32Array;
}

export interface FrameInput {
  /** Frame timestamp in ms (video frame time, not render time). */
  t: number;
  hands: HandFrame[];
  /** Video width / height aspect ratio (defaults to 16/9 when omitted). */
  aspect?: number;
}

export interface FaceBox {
  /** Normalized to the unmirrored camera frame. */
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
}

export function newHandFrame(): HandFrame {
  return { handed: 'Right', score: 0, world: new Float32Array(LM_FLOATS), image: new Float32Array(LM_FLOATS) };
}
