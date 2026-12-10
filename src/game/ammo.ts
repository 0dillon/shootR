// Magazine + floating ammo pickups. A pickup is grabbed by pinching over it
// and holding for `holdMs` (once per pinch), or by clicking it (mouse mode).

export const MAG_SIZE = 6;
export const PICKUP_GRAB_SLACK = 110;

/** Responsive grab slack: 110 px on desktop, scales down on narrow mobile screens so pickups don't turn the whole screen yellow. */
export function pickupGrabSlack(w: number, h: number): number {
  return Math.min(PICKUP_GRAB_SLACK, Math.max(36, Math.min(w, h) * 0.12));
}

export interface Pickup {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  born: number;
}

export interface PinchInput {
  handId: number;
  x: number;
  y: number;
  active: boolean;
}

interface PinchTrack {
  pickupId: number;
  overSince: number;
  consumed: boolean;
  wasActive: boolean;
}

export class AmmoSystem {
  ammo = MAG_SIZE;
  infinite = false;
  readonly pickups: Pickup[] = [];
  private nextId = 1;
  private spawnTimer = 0;
  private lastW = 1920;
  private lastH = 1080;
  private pinchTracks = new Map<number, PinchTrack>();
  /** Progress (0..1) of the current grab per pickup id, for rendering. */
  readonly grabProgress = new Map<number, number>();
  onReload: ((x: number, y: number) => void) | null = null;

  constructor(private maxPickups = 2) {}

  reset(): void {
    this.ammo = MAG_SIZE;
    this.pickups.length = 0;
    this.pinchTracks.clear();
  }

  tryFire(): boolean {
    if (this.infinite) return true;
    if (this.ammo <= 0) return false;
    this.ammo--;
    return true;
  }

  reload(x: number, y: number): void {
    this.ammo = MAG_SIZE;
    this.onReload?.(x, y);
  }

  update(dtSec: number, now: number, w: number, h: number): void {
    this.lastW = w;
    this.lastH = h;
    if (this.infinite) {
      this.pickups.length = 0;
      return;
    }
    const want = this.ammo < MAG_SIZE ? this.maxPickups : 0;
    this.spawnTimer -= dtSec;
    if (this.pickups.length < want && this.spawnTimer <= 0) {
      const minSide = Math.min(w, h);
      const r = minSide < 520 ? Math.max(24, minSide * 0.068) : Math.max(34, minSide * 0.045);
      const margin = r + (minSide < 520 ? 24 : 40);
      const ang = Math.random() * Math.PI * 2;
      const sp = 30 + Math.random() * 40;
      this.pickups.push({
        id: this.nextId++,
        x: margin + Math.random() * (w - margin * 2),
        y: margin + Math.random() * (h - margin * 2),
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp,
        r,
        born: now,
      });
      this.spawnTimer = 0.6;
    }
    if (want === 0) this.pickups.length = 0;
    for (const p of this.pickups) {
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      if (p.x < p.r || p.x > w - p.r) p.vx *= -1;
      if (p.y < p.r + 40 || p.y > h - p.r - 40) p.vy *= -1;
      p.x = Math.min(w - p.r, Math.max(p.r, p.x));
      p.y = Math.min(h - p.r - 40, Math.max(p.r + 40, p.y));
    }
  }

  private pickupAt(x: number, y: number, slack: number): Pickup | null {
    let best: Pickup | null = null;
    let bd = Infinity;
    for (const p of this.pickups) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < p.r + slack && d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  /** Mouse click: grab immediately. Returns true if a pickup was clicked. */
  clickAt(x: number, y: number): boolean {
    const p = this.pickupAt(x, y, 4);
    if (!p) return false;
    this.take(p);
    return true;
  }

  private take(p: Pickup): void {
    const i = this.pickups.indexOf(p);
    if (i >= 0) this.pickups.splice(i, 1);
    this.grabProgress.delete(p.id);
    this.reload(p.x, p.y);
  }

  /** Feed all current pinch cursors (screen px) each frame. */
  updatePinches(pinches: PinchInput[], now: number, holdMs: number): void {
    this.grabProgress.clear();
    const seen = new Set<number>();
    for (const pi of pinches) {
      seen.add(pi.handId);
      let tr = this.pinchTracks.get(pi.handId);
      if (!tr) {
        tr = { pickupId: -1, overSince: 0, consumed: false, wasActive: false };
        this.pinchTracks.set(pi.handId, tr);
      }
      if (!pi.active) {
        tr.consumed = false;
        tr.pickupId = -1;
        tr.wasActive = false;
        continue;
      }
      tr.wasActive = true;
      if (tr.consumed) continue;
      // Generous slack on desktop; scaled cleanly on narrow mobile viewports.
      const p = this.pickupAt(pi.x, pi.y, pickupGrabSlack(this.lastW, this.lastH));
      if (!p) {
        tr.pickupId = -1;
        continue;
      }
      if (tr.pickupId !== p.id) {
        tr.pickupId = p.id;
        tr.overSince = now;
      }
      const held = now - tr.overSince;
      this.grabProgress.set(p.id, holdMs > 0 ? Math.min(1, held / holdMs) : 1);
      if (held >= holdMs) {
        tr.consumed = true;
        this.take(p);
      }
    }
    for (const id of [...this.pinchTracks.keys()]) if (!seen.has(id)) this.pinchTracks.delete(id);
  }
}
