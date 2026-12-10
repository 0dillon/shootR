// Practice range (moving targets, 60 s) and precision drill (small static
// targets, measures aim error in px at 1080p to validate calibration).

import { MAG_SIZE, pickupGrabSlack } from '../../game/ammo';
import { button } from '../settingsPanel';
import { COLORS, drawAmmo, drawComicCard, drawFaceCircle, drawPickup, drawSidearm, sidearmAnchors } from '../fx';
import type { InputEvent } from '../input';
import { drawPointers, el, fmt, handleShooting, trackerStatus, type AppCtx, type Screen } from '../screen';

const ASSETS = `${import.meta.env.BASE_URL}assets/`;
const TARGET_IMG_URL = `${ASSETS}target-face.jpg`;
let targetImg: HTMLImageElement | null = null;
function getTargetImg(): HTMLImageElement | null {
  if (!targetImg && typeof Image !== 'undefined') {
    targetImg = new Image();
    targetImg.src = TARGET_IMG_URL;
  }
  return targetImg && targetImg.complete && targetImg.naturalWidth > 0 ? targetImg : null;
}

interface Target {
  id: number;
  x: number;
  y: number;
  groundY: number;
  hopHeight: number;
  hopVy: number;
  landedAt: number;
  r: number;
  baseR: number;
  vx: number;
  vy: number;
  goalX: number;
  goalY: number;
  pauseLeft: number;
  hopCooldown: number;
  dodgeCooldown: number;
  born: number;
}

const ROUND_SEC = 60;
const COMIC_HITS = ['BONK!', 'POW!', 'BAM!', 'ZAP!'];

function drawTarget(ctx: CanvasRenderingContext2D, t: { x: number; y: number; r: number; born?: number }, now: number): void {
  const img = getTargetImg();
  if (img) {
    const wobble = Math.sin((now - (t.born ?? 0)) / 260) * 0.08;
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.rotate(wobble);
    drawFaceCircle(ctx, img, 0, 0, t.r);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, t.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = COLORS.targetRing;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, t.r - 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const rings = [COLORS.targetRing, COLORS.target, COLORS.targetRing];
  rings.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r * (1 - i * 0.33), 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
  ctx.stroke();
}

export class PracticeScreen implements Screen {
  readonly showCamera = true;
  readonly usesAmmo = true;
  private targets: Target[] = [];
  private nextTargetId = 1;
  private score = 0;
  private shots = 0;
  private hits = 0;
  private streak = 0;
  private bestStreak = 0;
  private reactions: number[] = [];
  private startT = 0;
  private ended = false;
  private mode: 'chill' | 'vexed' = 'chill';
  private root: HTMLElement | null = null;
  private endPanel: HTMLElement | null = null;

  constructor(private app: AppCtx) {}

  enter(arg?: unknown): void {
    this.mode = arg === 'vexed' ? 'vexed' : 'chill';
    this.targets = [];
    this.score = this.shots = this.hits = this.streak = this.bestStreak = 0;
    this.reactions = [];
    this.startT = performance.now();
    this.ended = false;
    this.app.ammo.reset();
    this.app.ammo.infinite = false;
    this.app.weapon3d.setWeapon('pistol');
    this.root = el('div', 'corner');
    this.root.appendChild(button('Menu', () => this.app.go('menu')));
    this.app.ui.appendChild(this.root);
  }

  exit(): void {
    this.root?.remove();
    this.endPanel?.remove();
    this.endPanel = null;
    this.app.fx.clear();
  }

  private pickWaypoint(w: number, h: number, r: number): { gx: number; gy: number } {
    const padX = Math.max(90, r * 1.8);
    const minY = Math.max(130, r * 2.0);
    const maxY = Math.max(minY + 40, h - Math.max(145, r * 2.1));
    return {
      gx: padX + Math.random() * Math.max(40, w - padX * 2),
      gy: minY + Math.random() * (maxY - minY),
    };
  }

  private spawn(now: number): void {
    const { w, h } = this.app;
    const compact = Math.min(w, h) < 520;
    const baseR = compact ? 34 + Math.random() * 10 : 46 + Math.random() * 14;
    const start = this.pickWaypoint(w, h, baseR);
    const goal = this.pickWaypoint(w, h, baseR);
    const depthScale = 0.85 + 0.3 * Math.max(0, Math.min(1, start.gy / Math.max(1, h)));
    this.targets.push({
      id: this.nextTargetId++,
      x: start.gx,
      y: start.gy,
      groundY: start.gy,
      hopHeight: 0,
      hopVy: 0,
      landedAt: 0,
      baseR,
      r: baseR * depthScale,
      vx: 0,
      vy: 0,
      goalX: goal.gx,
      goalY: goal.gy,
      pauseLeft: 0.15 + Math.random() * 0.35,
      hopCooldown: 1.2 + Math.random() * 2.2,
      dodgeCooldown: 0.6,
      born: now,
    });
  }

  update(dt: number, now: number, events: InputEvent[]): void {
    const { w, h, ammo } = this.app;
    if (this.ended) return;
    if ((now - this.startT) / 1000 >= ROUND_SEC) {
      this.finish();
      return;
    }
    const vexed = this.mode === 'vexed';
    const maxTargets = vexed ? 5 : 3;
    while (this.targets.length < maxTargets) this.spawn(now);
    const elapsed = (now - this.startT) / 1000;
    const leadAim = this.app.input.aims()[0] ?? null;

    for (const t of this.targets) {
      const maxSpeed = (135 + Math.min(115, elapsed * 2.4)) * (vexed ? 1.42 : 1);
      t.hopCooldown -= dt * (vexed ? 1.5 : 1);
      t.dodgeCooldown -= dt * (vexed ? 1.45 : 1);

      if (leadAim && t.dodgeCooldown <= 0) {
        const dAim = Math.hypot(leadAim.x - t.x, leadAim.y - t.y);
        if (dAim < t.r * 1.9) {
          const awayX = t.x - leadAim.x;
          const awayY = t.groundY - leadAim.y;
          const len = Math.hypot(awayX, awayY) || 1;
          const padX = Math.max(90, t.r * 1.8);
          const minY = Math.max(130, t.r * 2.0);
          const maxY = Math.max(minY + 40, h - Math.max(145, t.r * 2.1));
          t.goalX = Math.max(padX, Math.min(w - padX, t.x + (awayX / len) * (180 + Math.random() * 140)));
          t.goalY = Math.max(minY, Math.min(maxY, t.groundY + (awayY / len) * (90 + Math.random() * 90)));
          t.pauseLeft = 0;
          t.dodgeCooldown = 1.4 + Math.random() * 1.1;
          if (t.hopHeight === 0 && Math.random() < 0.7) {
            t.hopVy = 320 + Math.random() * 110;
            t.hopCooldown = 1.8 + Math.random() * 1.8;
          }
        }
      }

      if (t.pauseLeft > 0) {
        t.pauseLeft -= dt;
        const drag = Math.exp(-7 * dt);
        t.vx *= drag;
        t.vy *= drag;
        if (t.pauseLeft <= 0) {
          const next = this.pickWaypoint(w, h, t.baseR);
          t.goalX = next.gx;
          t.goalY = next.gy;
        }
      } else {
        const dx = t.goalX - t.x;
        const dy = t.goalY - t.groundY;
        const dist = Math.hypot(dx, dy);
        if (dist < 28) {
          t.pauseLeft = 0.35 + Math.random() * 0.75;
        } else {
          const desiredSpeed = Math.min(maxSpeed, Math.max(55, dist * 1.9));
          const dvx = (dx / dist) * desiredSpeed;
          const dvy = (dy / dist) * desiredSpeed * 0.75;
          const accel = Math.min(1, dt * 4.8);
          t.vx += (dvx - t.vx) * accel;
          t.vy += (dvy - t.vy) * accel;
        }
      }

      if (t.hopHeight === 0 && t.hopCooldown <= 0 && Math.hypot(t.vx, t.vy) > 65) {
        t.hopVy = 280 + Math.random() * 120;
        t.hopCooldown = 2.0 + Math.random() * 2.5;
      }

      if (t.hopHeight > 0 || t.hopVy > 0) {
        t.hopHeight += t.hopVy * dt;
        t.hopVy -= 1180 * dt;
        if (t.hopHeight <= 0) {
          t.hopHeight = 0;
          t.hopVy = 0;
          t.landedAt = now;
        }
      }

      t.x += t.vx * dt;
      t.groundY += t.vy * dt;

      const padX = Math.max(70, t.r * 1.4);
      const minY = Math.max(120, t.r * 1.8);
      const maxY = Math.max(minY + 40, h - Math.max(130, t.r * 1.9));
      if (t.x < padX) {
        t.x = padX;
        t.vx = Math.abs(t.vx) * 0.4;
      } else if (t.x > w - padX) {
        t.x = w - padX;
        t.vx = -Math.abs(t.vx) * 0.4;
      }
      if (t.groundY < minY) {
        t.groundY = minY;
        t.vy = Math.abs(t.vy) * 0.4;
      } else if (t.groundY > maxY) {
        t.groundY = maxY;
        t.vy = -Math.abs(t.vy) * 0.4;
      }

      const depthScale = 0.85 + 0.3 * Math.max(0, Math.min(1, t.groundY / Math.max(1, h)));
      t.r = t.baseR * depthScale;
      t.y = t.groundY - t.hopHeight;
    }
    ammo.update(dt, now, w, h);
    handleShooting(this.app, events, ammo, now, (x, y) => {
      this.shots++;
      const { ejectX, ejectY } = this.app.weapon3d.getAnchors(w, h) ?? sidearmAnchors(w, h, x, y);
      this.app.fx.ejectShell(ejectX, ejectY, now);
      let best = -1;
      let bd = Infinity;
      this.targets.forEach((t, i) => {
        const dHead = Math.hypot(t.x - x, t.y - t.r * 0.82 - y);
        const dBody = Math.hypot(t.x - x, t.y + t.r * 0.05 - y);
        const dLegs = Math.hypot(t.x - x, t.y + t.r * 0.85 - y);
        const hit = dHead <= t.r * 0.8 || dBody <= t.r * 0.95 || dLegs <= t.r * 0.8;
        if (hit && dHead < bd) {
          bd = dHead;
          best = i;
        }
      });
      if (best >= 0) {
        const t = this.targets[best];
        const react = now - t.born;
        const bullseye = bd < t.r * 0.65;
        this.streak++;
        if (this.streak > this.bestStreak) this.bestStreak = this.streak;
        const streakBonus = Math.min(100, (this.streak - 1) * 15);
        const pts = 100 + Math.round(Math.max(0, 1500 - react) / 15) + (bullseye ? 50 : 0) + streakBonus;
        this.score += pts;
        this.hits++;
        this.reactions.push(react);
        this.targets.splice(best, 1);
        if (this.app.stage3d.available) {
          this.app.stage3d.triggerHit(t.id, t.x, t.y, t.r, now, bullseye);
          this.app.fx.popTarget(t.x, t.y, t.r, now, null, bullseye);
        } else {
          this.app.fx.popTarget(t.x, t.y, t.r, now, getTargetImg(), bullseye);
        }
        const word = COMIC_HITS[this.hits % COMIC_HITS.length];
        const tag = bullseye ? `HEADSHOT +${pts}` : this.streak >= 3 ? `×${this.streak} +${pts}` : `${word} +${pts}`;
        this.app.fx.hit(x, y, now, bullseye ? 'head' : 'body', tag);
        if (bullseye) this.app.sfx.headshot();
        else this.app.sfx.hit();
      } else {
        this.streak = 0;
        this.app.fx.hit(x, y, now, 'miss');
      }
    });
    if (this.app.stage3d.available) this.app.stage3d.syncTargets(this.targets);
  }

  private finish(): void {
    this.ended = true;
    this.app.weapon3d.setWeapon('none');
    const acc = this.shots ? (100 * this.hits) / this.shots : 0;
    const rank = this.score >= 4500 ? 'S' : this.score >= 2800 ? 'A' : this.score >= 1500 ? 'B' : 'C';
    const p = el('div', 'panel center');
    p.innerHTML = `<h2>Time's up!</h2>
      <div class="rank-row">
        <div class="rank-stamp">RANK ${rank}</div>
      </div>
      <table class="stats">
        <tr><td>Score</td><td>${this.score}</td></tr>
        <tr><td>Hits</td><td>${this.hits} / ${this.shots} (${fmt(acc)}%)</td></tr>
        <tr><td>Best streak</td><td>×${this.bestStreak}</td></tr>
      </table>`;
    const row = el('div', 'row');
    row.append(button('Play again', () => this.app.go('practice', this.mode), 'primary'), button('Menu', () => this.app.go('menu'), 'sunny'));
    p.append(row);
    this.endPanel?.remove();
    this.endPanel = p;
    this.app.ui.appendChild(p);
  }

  render(ctx: CanvasRenderingContext2D, now: number, dt: number): void {
    const { w, h, ammo } = this.app;
    const aims = this.app.input.aims();
    const leadAim = aims[0] ?? { x: w / 2, y: h / 2 };
    if (this.app.stage3d.available) {
      this.app.stage3d.render(ctx, dt, now, aims[0] ? aims[0].x : null, aims[0] ? aims[0].y : null);
    } else {
      for (const t of this.targets) drawTarget(ctx, t, now);
    }
    const slack = pickupGrabSlack(w, h);
    for (const p of ammo.pickups) {
      const inRange = aims.some((a) => Math.hypot(a.x - p.x, a.y - p.y) < p.r + slack);
      drawPickup(ctx, p, now, ammo.grabProgress.get(p.id) ?? 0, inRange);
    }

    if (this.app.weapon3d.available && !this.ended) {
      this.app.weapon3d.render(dt, now, w, h, leadAim.x, leadAim.y);
    } else if (!this.ended) {
      drawSidearm(ctx, w, h, leadAim.x, leadAim.y, this.app.fx.lastShotAt, now);
    }

    const left = Math.max(0, ROUND_SEC - (now - this.startT) / 1000);
    const acc = this.shots ? (100 * this.hits) / this.shots : 0;
    const compact = w < 520;

    // Top-left Score + Streak card
    const scW = compact ? 106 : 148;
    const pad = compact ? 10 : 14;
    drawComicCard(ctx, pad, pad, scW, this.streak >= 2 ? (compact ? 48 : 56) : (compact ? 34 : 38));
    ctx.font = `800 ${compact ? 17 : 20}px "Barlow Condensed", system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.text;
    ctx.fillText(`SCORE ${this.score}`, pad + 10, pad + (compact ? 22 : 25));
    if (this.streak >= 2) {
      ctx.font = `700 ${compact ? 11 : 12.5}px "Space Grotesk", system-ui, sans-serif`;
      ctx.fillStyle = COLORS.pinch;
      ctx.fillText(`STREAK ×${this.streak}`, pad + 10, pad + (compact ? 40 : 45));
    }

    // Top-center Timer pill
    const urgent = left <= 10;
    const tmW = compact ? 66 : 88;
    drawComicCard(ctx, w / 2 - tmW / 2, pad, tmW, compact ? 34 : 40, urgent ? 'rgba(180, 38, 28, 0.92)' : 'rgba(20, 22, 27, 0.86)', 10);
    ctx.font = `800 ${compact ? 20 : 24}px "Barlow Condensed", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = urgent ? '#ffffff' : COLORS.text;
    ctx.fillText(`${left.toFixed(0)}s`, w / 2, pad + (compact ? 24 : 28));

    // Top-right Hits & Accuracy card
    const htW = compact ? 102 : 136;
    drawComicCard(ctx, w - htW - pad, pad, htW, compact ? 44 : 52);
    ctx.textAlign = 'right';
    ctx.font = `800 ${compact ? 15 : 18}px "Barlow Condensed", system-ui, sans-serif`;
    ctx.fillStyle = COLORS.text;
    ctx.fillText(`HITS ${this.hits}/${this.shots}`, w - pad - 10, pad + (compact ? 19 : 22));
    ctx.font = `600 ${compact ? 10.5 : 12}px "Space Grotesk", system-ui, sans-serif`;
    ctx.fillStyle = COLORS.dim;
    ctx.fillText(`${fmt(acc)}% ACC`, w - pad - 10, pad + (compact ? 35 : 40));

    drawAmmo(ctx, ammo.ammo, MAG_SIZE, compact ? 19 : 28, h - (compact ? 88 : 106), compact);
    drawPointers(ctx, this.app, ammo);
  }

  status(): string {
    return trackerStatus(this.app, this.app.ammo);
  }
}

const DRILL_TARGETS = 12;

export class PrecisionScreen implements Screen {
  readonly showCamera = true;
  private target: { id: number; x: number; y: number; r: number; born: number } | null = null;
  private nextTargetId = 1000;
  private errors: number[] = [];
  private offsets: Array<[number, number]> = [];
  private hits = 0;
  private nextAt = 0;
  private done = false;
  private root: HTMLElement | null = null;
  private endPanel: HTMLElement | null = null;

  constructor(private app: AppCtx) {}

  enter(): void {
    this.errors = [];
    this.offsets = [];
    this.hits = 0;
    this.done = false;
    this.target = null;
    this.nextAt = performance.now() + 600;
    this.app.ammo.reset();
    this.app.ammo.infinite = true;
    this.app.weapon3d.setWeapon('pistol');
    this.root = el('div', 'corner');
    this.root.appendChild(button('Menu', () => this.app.go('menu')));
    this.app.ui.appendChild(this.root);
  }

  exit(): void {
    this.root?.remove();
    this.endPanel?.remove();
    this.endPanel = null;
    this.app.ammo.infinite = false;
    this.app.fx.clear();
  }

  update(_dt: number, now: number, events: InputEvent[]): void {
    if (this.done) return;
    const { w, h } = this.app;
    if (!this.target && now >= this.nextAt) {
      const r = Math.max(18, 22 * (h / 1080));
      const mx = w * 0.12;
      const my = h * 0.14;
      this.target = { id: this.nextTargetId++, x: mx + Math.random() * (w - 2 * mx), y: my + Math.random() * (h - 2 * my), r, born: now };
    }
    handleShooting(this.app, events, this.app.ammo, now, (x, y) => {
      const t = this.target;
      if (!t) return;
      const { ejectX, ejectY } = this.app.weapon3d.getAnchors(w, h) ?? sidearmAnchors(w, h, x, y);
      this.app.fx.ejectShell(ejectX, ejectY, now);
      const s = 1080 / h;
      const err = Math.hypot(x - t.x, y - t.y) * s;
      this.errors.push(err);
      this.offsets.push([(x - t.x) * s, (y - t.y) * s]);
      const hit = Math.hypot(x - t.x, y - t.y) <= t.r;
      if (hit) {
        this.hits++;
        if (this.app.stage3d.available) {
          this.app.stage3d.triggerHit(t.id, t.x, t.y, t.r, now, true);
          this.app.fx.popTarget(t.x, t.y, t.r, now, null, true);
        } else {
          this.app.fx.popTarget(t.x, t.y, t.r, now, getTargetImg(), true);
        }
        this.app.sfx.hit();
      }
      this.app.fx.hit(x, y, now, hit ? 'head' : 'miss', `${err.toFixed(0)}px`);
      this.target = null;
      this.nextAt = now + 450;
      if (this.errors.length >= DRILL_TARGETS) this.finish();
    });
    if (this.app.stage3d.available) {
      this.app.stage3d.syncTargets(this.target ? [{ ...this.target, vx: 0, vy: 0 }] : []);
    }
  }

  private finish(): void {
    this.done = true;
    this.app.weapon3d.setWeapon('none');
    const e = [...this.errors].sort((a, b) => a - b);
    const mean = e.reduce((a, b) => a + b, 0) / e.length;
    const med = e[e.length >> 1];
    const pass = mean <= 40;
    const p = el('div', 'panel center');
    p.innerHTML = `<h2>Precision</h2>
      <p class="big ${pass ? 'ok' : 'warn'}">${mean.toFixed(0)} px avg error</p>
      <table class="stats">
        <tr><td>Median</td><td>${med.toFixed(0)} px</td></tr>
        <tr><td>Worst</td><td>${e[e.length - 1].toFixed(0)} px</td></tr>
        <tr><td>Direct hits</td><td>${this.hits} / ${e.length}</td></tr>
      </table>`;
    const row = el('div', 'row');
    row.append(
      button('Retry', () => this.app.go('precision'), 'primary'),
      ...(this.app.tracker ? [button('Calibrate aim', () => this.app.go('aimcal'))] : []),
      button('Menu', () => this.app.go('menu'), 'sunny'),
    );
    p.append(row);
    this.endPanel?.remove();
    this.endPanel = p;
    this.app.ui.appendChild(p);
  }

  render(ctx: CanvasRenderingContext2D, now: number, dt: number): void {
    const { w, h } = this.app;
    if (this.app.stage3d.available) {
      const leadAim = this.app.input.aims()[0] ?? null;
      this.app.stage3d.render(ctx, dt, now, leadAim ? leadAim.x : null, leadAim ? leadAim.y : null);
    }
    if (this.target) {
      const t = this.target;
      if (!this.app.stage3d.available) drawTarget(ctx, t, now);
      ctx.strokeStyle = 'rgba(27, 22, 38, 0.35)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.arc(t.x, t.y, 40 * (h / 1080), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    drawComicCard(ctx, 14, 14, 176, 54);
    ctx.textAlign = 'left';
    ctx.font = '800 18px "Barlow Condensed", system-ui, sans-serif';
    ctx.fillStyle = COLORS.text;
    ctx.fillText(`SHOT ${this.errors.length}/${DRILL_TARGETS}`, 25, 36);
    ctx.font = '600 12px "Space Grotesk", system-ui, sans-serif';
    ctx.fillStyle = COLORS.dim;
    ctx.fillText(
      this.errors.length ? `Avg ${(this.errors.reduce((a, b) => a + b, 0) / this.errors.length).toFixed(0)} px` : 'Hit the targets',
      25,
      55,
    );

    if (this.done) {
      const cx = w / 2;
      const cy = h * 0.22;
      const k = (h / 1080) * 1.2;
      ctx.strokeStyle = 'rgba(27, 22, 38, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 40 * k, 0, Math.PI * 2);
      ctx.moveTo(cx - 60 * k, cy);
      ctx.lineTo(cx + 60 * k, cy);
      ctx.moveTo(cx, cy - 60 * k);
      ctx.lineTo(cx, cy + 60 * k);
      ctx.stroke();
      ctx.fillStyle = COLORS.red;
      for (const [dx, dy] of this.offsets) {
        ctx.beginPath();
        ctx.arc(cx + dx * k, cy + dy * k, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const leadAim = this.app.input.aims()[0] ?? null;
      const ax = leadAim ? leadAim.x : w / 2;
      const ay = leadAim ? leadAim.y : h / 2;
      if (this.app.weapon3d.available) this.app.weapon3d.render(dt, now, w, h, ax, ay);
      else drawSidearm(ctx, w, h, ax, ay, this.app.fx.lastShotAt, now);
      drawPointers(ctx, this.app, null);
    }
  }

  status(): string {
    return trackerStatus(this.app, null);
  }
}
