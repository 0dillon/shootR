// Keeps stable hand identities across frames by matching each detection to
// an existing track using handedness + nearest wrist position.

import type { HandFrame, Handedness } from './types';

export interface Track {
  id: number;
  active: boolean;
  handed: Handedness;
  wristX: number;
  wristY: number;
  lastSeen: number;
}

export const MAX_HANDS = 2;
/** Cost added when handedness disagrees (in normalized image units). */
const HANDEDNESS_PENALTY = 0.15;

export class HandTracker {
  readonly tracks: Track[] = Array.from({ length: MAX_HANDS }, () => ({
    id: -1, active: false, handed: 'Right' as Handedness, wristX: 0, wristY: 0, lastSeen: 0,
  }));
  /** For each detection index of the last assign(): matched slot (-1 = dropped). */
  readonly assignment = new Int8Array(MAX_HANDS);
  private nextId = 1;
  private used = new Uint8Array(MAX_HANDS);

  reset(): void {
    for (const t of this.tracks) t.active = false;
  }

  /**
   * Expire stale tracks and match detections. Returns a bitmask of slots that
   * received a new identity this frame, so callers can reset per-hand state.
   */
  assign(hands: HandFrame[], t: number, lostResetMs: number, maxDist: number): number {
    let reinit = 0;
    for (const tr of this.tracks) {
      if (tr.active && t - tr.lastSeen > lostResetMs) tr.active = false;
    }
    this.used.fill(0);
    this.assignment.fill(-1);
    const n = Math.min(hands.length, MAX_HANDS);
    const activeCount = this.tracks.reduce((acc, tr) => acc + (tr.active ? 1 : 0), 0);
    // In a single-hand scene, tolerate larger frame-to-frame wrist jumps so
    // fast aim snaps or brisk recoil flicks never reset the hand identity.
    const matchDist = n === 1 && activeCount === 1 ? Math.max(maxDist, 0.55) : maxDist;

    // Greedy min-cost matching (n <= 2, so at most 4 pairs).
    for (let iter = 0; iter < n; iter++) {
      let best = Infinity;
      let bi = -1;
      let bs = -1;
      for (let i = 0; i < n; i++) {
        if (this.assignment[i] !== -1) continue;
        const h = hands[i];
        for (let s = 0; s < MAX_HANDS; s++) {
          const tr = this.tracks[s];
          if (!tr.active || this.used[s]) continue;
          const d = Math.hypot(h.image[0] - tr.wristX, h.image[1] - tr.wristY);
          if (d > matchDist) continue;
          const cost = d + (h.handed === tr.handed ? 0 : HANDEDNESS_PENALTY);
          if (cost < best) {
            best = cost;
            bi = i;
            bs = s;
          }
        }
      }
      if (bi < 0) break;
      this.assignment[bi] = bs;
      this.used[bs] = 1;
    }

    // Unmatched detections start new tracks in free slots.
    for (let i = 0; i < n; i++) {
      if (this.assignment[i] !== -1) continue;
      for (let s = 0; s < MAX_HANDS; s++) {
        const tr = this.tracks[s];
        if (!tr.active && !this.used[s]) {
          tr.active = true;
          tr.id = this.nextId++;
          this.assignment[i] = s;
          this.used[s] = 1;
          reinit |= 1 << s;
          break;
        }
      }
    }

    for (let i = 0; i < n; i++) {
      const s = this.assignment[i];
      if (s < 0) continue;
      const tr = this.tracks[s];
      const h = hands[i];
      tr.handed = h.handed;
      tr.wristX = h.image[0];
      tr.wristY = h.image[1];
      tr.lastSeen = t;
    }
    return reinit;
  }
}
