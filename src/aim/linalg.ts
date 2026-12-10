// Tiny dense linear algebra for calibration fitting (n <= ~6 unknowns).

/** Solve A x = b in place via Gaussian elimination with partial pivoting. */
export function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) throw new Error('singular matrix');
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * Ridge regression: minimize |X w - y|^2 + lambda * |w[1..]|^2
 * (the intercept column 0 is not penalized).
 */
export function ridge(X: number[][], y: number[], lambda: number): number[] {
  const p = X[0].length;
  const A = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const b = new Array<number>(p).fill(0);
  for (let i = 0; i < X.length; i++) {
    const xi = X[i];
    for (let r = 0; r < p; r++) {
      b[r] += xi[r] * y[i];
      for (let c = 0; c < p; c++) A[r][c] += xi[r] * xi[c];
    }
  }
  for (let r = 1; r < p; r++) A[r][r] += lambda;
  return solve(A, b);
}
