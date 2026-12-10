// Fixed-capacity struct-of-arrays ring buffer. No allocation after construction.

export class SampleRing {
  readonly t: Float64Array;
  readonly cols: Float64Array[];
  private head = 0;
  size = 0;

  constructor(readonly capacity: number, numCols: number) {
    this.t = new Float64Array(capacity);
    this.cols = Array.from({ length: numCols }, () => new Float64Array(capacity));
  }

  clear(): void {
    this.head = 0;
    this.size = 0;
  }

  /** Push a sample (columns zeroed); fill columns with set(col, 0, v). */
  push(t: number): void {
    const slot = this.head;
    this.t[slot] = t;
    for (const c of this.cols) c[slot] = 0;
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size++;
  }

  /** Physical slot of the k-th newest sample (k = 0 is newest). */
  slot(k: number): number {
    return (this.head - 1 - k + this.capacity * 2) % this.capacity;
  }

  timeAt(k: number): number {
    return this.t[this.slot(k)];
  }

  get(col: number, k: number): number {
    return this.cols[col][this.slot(k)];
  }

  set(col: number, k: number, v: number): void {
    this.cols[col][this.slot(k)] = v;
  }

  /** Index k of the newest sample with time <= tTarget (or the oldest sample). */
  findAtOrBefore(tTarget: number): number {
    for (let k = 0; k < this.size; k++) {
      if (this.timeAt(k) <= tTarget) return k;
    }
    return Math.max(0, this.size - 1);
  }
}
