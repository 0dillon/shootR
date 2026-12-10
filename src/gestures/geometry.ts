// Allocation-free 3D helpers operating directly on flat landmark arrays.

/** Euclidean distance between landmarks i and j. */
export function dist(lm: Float32Array, i: number, j: number): number {
  const a = i * 3;
  const b = j * 3;
  const dx = lm[a] - lm[b];
  const dy = lm[a + 1] - lm[b + 1];
  const dz = lm[a + 2] - lm[b + 2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
