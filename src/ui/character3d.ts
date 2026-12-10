// Lightweight Pixar-style 3D character target renderer with realistic locomotion.
// Draws directly onto the main game canvas (zero offscreen blits, zero shadowBlur)
// with speed-synced running strides, smooth horizontal turning, grounded jump
// shadows, landing squash-and-stretch + dust puffs, scared reactions, and cartoon KO.

const BASE = `${import.meta.env.BASE_URL}assets/`;

export interface StageTargetInput {
  id: number;
  /** Visual center X (px). */
  x: number;
  /** Visual center Y including any vertical jump offset (px). */
  y: number;
  /** Ground-plane Y beneath the character (px); defaults to y when grounded. */
  groundY?: number;
  /** Current jump height above ground (px, >= 0). */
  hopHeight?: number;
  /** Timestamp of most recent landing (ms) for squash-and-stretch. */
  landedAt?: number;
  r: number;
  vx: number;
  vy: number;
  born: number;
}

interface ActiveChar {
  id: number;
  x: number;
  y: number;
  groundY: number;
  hopHeight: number;
  landedAt: number;
  lastLandedAt: number;
  r: number;
  vx: number;
  vy: number;
  born: number;
  phase: number;
  stride: number;
  facing: number; // target +1 (right) or -1 (left)
  turnX: number; // smoothed -1..+1 for 3D turn feel
  scared: boolean;
}

interface DustPuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  born: number;
  life: number;
}

interface DyingChar {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  born: number;
  duration: number;
  bullseye: boolean;
  flipX: number;
}

function loadSprite(name: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const img = new Image();
  img.src = `${BASE}${name}`;
  return img;
}

function ready(img: HTMLImageElement | null): img is HTMLImageElement {
  return !!img && img.complete && img.naturalWidth > 0;
}

export class Character3DStage {
  private aliveImg: HTMLImageElement | null = null;
  private run1Img: HTMLImageElement | null = null;
  private run2Img: HTMLImageElement | null = null;
  private scaredImg: HTMLImageElement | null = null;
  private koImg: HTMLImageElement | null = null;
  private active = new Map<number, ActiveChar>();
  private dying: DyingChar[] = [];
  private dust: DustPuff[] = [];

  constructor() {
    this.aliveImg = loadSprite('char-alive.png');
    this.run1Img = loadSprite('char-run1.png');
    this.run2Img = loadSprite('char-run2.png');
    this.scaredImg = loadSprite('char-scared.png');
    this.koImg = loadSprite('char-ko.png');
  }

  get available(): boolean {
    return ready(this.aliveImg);
  }

  private spawnDust(x: number, y: number, now: number, count = 5): void {
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      this.dust.push({
        x: x + side * (8 + Math.random() * 14),
        y: y + (Math.random() - 0.5) * 6,
        vx: side * (28 + Math.random() * 55),
        vy: -(12 + Math.random() * 26),
        r: 5 + Math.random() * 6,
        born: now,
        life: 240 + Math.random() * 160,
      });
    }
  }

  syncTargets(targets: StageTargetInput[]): void {
    const seen = new Set<number>();
    for (const t of targets) {
      seen.add(t.id);
      let entry = this.active.get(t.id);
      const gy = t.groundY ?? t.y;
      const hh = t.hopHeight ?? 0;
      const la = t.landedAt ?? 0;
      if (!entry) {
        entry = {
          id: t.id,
          x: t.x,
          y: t.y,
          groundY: gy,
          hopHeight: hh,
          landedAt: la,
          lastLandedAt: la,
          r: t.r,
          vx: t.vx,
          vy: t.vy,
          born: t.born,
          phase: (t.id * 1.91) % (Math.PI * 2),
          stride: 0,
          facing: t.vx < 0 ? -1 : 1,
          turnX: t.vx < 0 ? -1 : 1,
          scared: false,
        };
        this.active.set(t.id, entry);
      } else {
        entry.x = t.x;
        entry.y = t.y;
        entry.groundY = gy;
        entry.hopHeight = hh;
        entry.landedAt = la;
        entry.r = t.r;
        entry.vx = t.vx;
        entry.vy = t.vy;
      }
    }
    for (const id of [...this.active.keys()]) {
      if (!seen.has(id)) this.active.delete(id);
    }
  }

  triggerHit(id: number, x: number, y: number, r: number, now: number, bullseye = false): void {
    const existing = this.active.get(id);
    const flipX = existing ? (existing.facing >= 0 ? 1 : -1) : Math.random() < 0.5 ? -1 : 1;
    this.active.delete(id);
    const dir = Math.random() < 0.5 ? -1 : 1;
    this.dying.push({
      x,
      y,
      r,
      vx: dir * (130 + Math.random() * 150),
      vy: -(280 + Math.random() * 140),
      rot: 0,
      vRot: dir * (4.8 + Math.random() * 2.8),
      born: now,
      duration: 1300,
      bullseye,
      flipX,
    });
  }

  clear(): void {
    this.active.clear();
    this.dying.length = 0;
    this.dust.length = 0;
  }

  /** Draw all alive and KO characters directly onto the main 2D canvas. */
  render(ctx: CanvasRenderingContext2D, dt: number, now: number, aimX: number | null, aimY: number | null): void {
    const sec = now * 0.001;

    // Render subtle sneaker dust puffs on landings & quick sprints
    this.dust = this.dust.filter((p) => now - p.born < p.life);
    for (const p of this.dust) {
      const a = 1 - (now - p.born) / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.fillStyle = `rgba(215, 224, 238, ${a * 0.35})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1.3 - a * 0.4), 0, Math.PI * 2);
      ctx.fill();
    }

    // Back-to-front by groundY so characters lower on screen naturally overlap those further back
    const aliveList = [...this.active.values()].sort((a, b) => a.groundY - b.groundY);
    for (const a of aliveList) {
      const distAim = aimX !== null && aimY !== null ? Math.hypot(aimX - a.x, aimY - a.y) : Infinity;
      a.scared = distAim < a.r * 2.25;

      const speed = Math.hypot(a.vx, a.vy);
      const running = speed > 36;
      const airborne = a.hopHeight > 6;

      // Smoothly update facing direction when moving horizontally
      if (Math.abs(a.vx) > 22) a.facing = a.vx >= 0 ? 1 : -1;
      a.turnX += (a.facing - a.turnX) * Math.min(1, dt * 13);
      // Avoid squashing to literal 0 width mid-turn
      const flipScale = Math.abs(a.turnX) < 0.14 ? (a.turnX < 0 ? -0.14 : 0.14) : a.turnX;

      // Advance speed-synced run stride phase
      const prevStep = Math.floor(a.stride / Math.PI);
      if (running && !airborne) {
        a.stride += (0.048 * speed + 3.2) * dt;
        // Occasional light footstep puff on stride push-off
        if (Math.floor(a.stride / Math.PI) !== prevStep && speed > 110) {
          this.spawnDust(a.x - a.facing * a.r * 0.25, a.groundY + a.r * 1.4, now, 2);
        }
      }

      // Spawn dust burst on jump landing
      if (a.landedAt > a.lastLandedAt) {
        a.lastLandedAt = a.landedAt;
        this.spawnDust(a.x, a.groundY + a.r * 1.42, now, 6);
      }

      // Pick sprite based on state: scared -> airborne bound -> 4-phase run cycle -> idle
      let sprite = this.aliveImg;
      if (a.scared && ready(this.scaredImg)) {
        sprite = this.scaredImg;
      } else if (airborne && ready(this.run2Img)) {
        sprite = this.run2Img;
      } else if (running && ready(this.run1Img) && ready(this.run2Img)) {
        const cycle = ((a.stride % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        if (cycle < Math.PI * 0.45) sprite = this.aliveImg;
        else if (cycle < Math.PI * 1.05) sprite = this.run1Img;
        else if (cycle < Math.PI * 1.6) sprite = this.run2Img;
        else sprite = this.run1Img;
      }
      if (!ready(sprite)) continue;

      const spawnAge = Math.min(1, (now - a.born) / 220);
      const pop = spawnAge < 1
        ? 1 - Math.pow(1 - spawnAge, 3) * Math.cos(spawnAge * Math.PI * 1.5)
        : 1;

      // Landing elastic squash-and-stretch (180 ms)
      const landAge = now - a.landedAt;
      let landSquashX = 1;
      let landSquashY = 1;
      if (a.landedAt > 0 && landAge >= 0 && landAge < 180) {
        const k = Math.sin((landAge / 180) * Math.PI) * (1 - landAge / 180);
        landSquashX = 1 + k * 0.22;
        landSquashY = 1 - k * 0.18;
      }

      // Natural run bounce + airborne stretch + idle breathing
      const runBounce = running && !airborne ? -Math.abs(Math.sin(a.stride)) * a.r * 0.22 : 0;
      const idleBreath = !running && !airborne ? Math.sin(sec * 5.2 + a.phase) : 0;
      const airStretchY = airborne ? 1 + Math.min(0.12, a.hopHeight / 420) : 1;
      const airStretchX = airborne ? 1 / Math.sqrt(airStretchY) : 1;

      const sx = (1 - idleBreath * 0.03) * airStretchX * landSquashX * pop;
      const sy = (1 + idleBreath * 0.035) * airStretchY * landSquashY * pop;

      const shiverX = a.scared ? Math.sin(sec * 52 + a.phase) * 3 : 0;
      const lean = a.scared
        ? Math.sin(sec * 18 + a.phase) * 0.06
        : Math.max(-0.16, Math.min(0.16, a.vx / 700));

      const drawH = a.r * 2.95;
      const drawW = drawH * (sprite.naturalWidth / sprite.naturalHeight);

      // Grounded 3D shadow: stays on groundY and shrinks smoothly as he jumps higher!
      const shadowScale = Math.max(0.42, 1 - (a.hopHeight - runBounce) / 260) * pop;
      ctx.save();
      ctx.fillStyle = a.scared
        ? `rgba(255, 90, 65, ${0.26 * shadowScale})`
        : `rgba(0, 0, 0, ${0.38 * shadowScale})`;
      ctx.beginPath();
      ctx.ellipse(a.x + shiverX, a.groundY + drawH * 0.48, a.r * 0.72 * shadowScale, a.r * 0.21 * shadowScale, 0, 0, Math.PI * 2);
      ctx.fill();

      // Draw character sprite (keep scared/idle upright facing forward, flip running poses along velocity!)
      const useFlip = sprite === this.run1Img || sprite === this.run2Img ? flipScale : 1;
      ctx.translate(a.x + shiverX, a.y + runBounce);
      ctx.rotate(lean);
      ctx.scale(useFlip * sx, sy);
      ctx.drawImage(sprite, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    }

    // Draw cartoon KO characters on top of alive ones
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i];
      const elapsed = now - d.born;
      if (elapsed >= d.duration) {
        this.dying.splice(i, 1);
        continue;
      }
      const p = elapsed / d.duration;

      let shakeX = 0;
      let shakeY = 0;
      if (elapsed > 360) {
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.vy += 1150 * dt;
        d.rot += d.vRot * dt;
      } else {
        const decay = 1 - elapsed / 360;
        shakeX = Math.sin(elapsed * 0.09) * 10 * decay;
        shakeY = Math.cos(elapsed * 0.11) * 7 * decay;
        d.rot = Math.sin(elapsed * 0.03) * 0.16;
      }

      const sprite = ready(this.koImg) ? this.koImg : this.aliveImg;
      if (!ready(sprite)) continue;

      const impactPop = elapsed < 340 ? 1 + Math.sin((elapsed / 340) * Math.PI) * 0.24 : 1;
      const tailScale = p > 0.45 ? Math.max(0.35, 1 - (p - 0.45) * 0.65) : 1;
      const alpha = p > 0.72 ? Math.max(0, 1 - (p - 0.72) / 0.28) : 1;

      const drawH = d.r * 3.35 * impactPop * tailScale;
      const drawW = drawH * (sprite.naturalWidth / sprite.naturalHeight);

      if (elapsed < 260) {
        const rp = elapsed / 260;
        ctx.save();
        ctx.strokeStyle = d.bullseye
          ? `rgba(255, 210, 74, ${(1 - rp) * 0.9})`
          : `rgba(255, 107, 61, ${(1 - rp) * 0.85})`;
        ctx.lineWidth = (1 - rp) * 7 + 2;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r * (0.6 + rp * 1.7), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(d.x + shakeX, d.y + shakeY);
      ctx.rotate(d.rot);
      ctx.scale(d.flipX, 1);
      ctx.drawImage(sprite, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    }
  }
}
