// Big Head Tommy mode: his giant 3D head fills the screen while you unload a
// 50-round rapid-fire drum-mag Tommy Gun into it. Flicking with hand tracking
// unleashes a continuous full-auto burst following your live fingertip (flick
// again to keep spraying non-stop); mouse/space hold sprays continuously.

import { pickupGrabSlack } from '../../game/ammo';
import { button } from '../settingsPanel';
import { COLORS, drawComicCard, drawPickup } from '../fx';
import type { InputEvent } from '../input';
import { drawPointers, el, trackerStatus, type AppCtx, type Screen } from '../screen';

const BASE = `${import.meta.env.BASE_URL}assets/`;
const TOMMY_MAG = 50;
const FIRE_RATE_MS = 78; // ~12.8 rounds/sec classic Chicago Typewriter RPM!
const HAND_BURST_MS = 1150;
const KO_HOLD_MS = 2300;
const BASE_BOSS_HP = 38;

interface ShellCasing {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  born: number;
}

interface FaceMark {
  ox: number;
  oy: number;
  born: number;
  kind: 'star' | 'splat';
}

interface Confetti {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  born: number;
  life: number;
}

function loadImg(name: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const i = new Image();
  i.src = `${BASE}${name}`;
  return i;
}

function ready(img: HTMLImageElement | null): img is HTMLImageElement {
  return !!img && img.complete && img.naturalWidth > 0;
}

export class TommyScreen implements Screen {
  readonly showCamera = true;
  readonly usesAmmo = true;

  private root: HTMLElement | null = null;
  private aliveImg = loadImg('head-alive.png');
  private hitImg = loadImg('head-hit.png');
  private koImg = loadImg('head-ko.png');

  private drum = TOMMY_MAG;
  private nextBulletAt = 0;
  private burstUntil = 0;
  private mouseDown = false;
  private spaceDown = false;
  private muzzleAt = -Infinity;
  private gunRecoil = 0;
  private barrelHeat = 0;
  private lastVoiceAt = -Infinity;

  private headOffX = 0;
  private headOffY = 0;
  private headVx = 0;
  private headVy = 0;
  private headRot = 0;
  private headVRot = 0;
  private headSquash = 0;
  private hitFaceUntil = 0;

  private bossMaxHp = BASE_BOSS_HP;
  private bossHp = BASE_BOSS_HP;
  private koUntil = 0;
  private koCount = 0;
  private totalHits = 0;
  private combo = 0;
  private lastHitAt = -Infinity;
  private score = 0;

  private shells: ShellCasing[] = [];
  private marks: FaceMark[] = [];
  private confetti: Confetti[] = [];

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement)?.tagName === 'BUTTON') return;
    this.mouseDown = true;
  };
  private onPointerUp = () => {
    this.mouseDown = false;
  };
  private onKeyDown = (e: KeyboardEvent) => {
    if (e.code === 'Space') this.spaceDown = true;
  };
  private onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Space') this.spaceDown = false;
  };

  constructor(private app: AppCtx) {}

  enter(): void {
    this.drum = TOMMY_MAG;
    this.nextBulletAt = 0;
    this.burstUntil = 0;
    this.mouseDown = false;
    this.spaceDown = false;
    this.muzzleAt = -Infinity;
    this.gunRecoil = 0;
    this.barrelHeat = 0;
    this.lastVoiceAt = -Infinity;
    this.headOffX = this.headOffY = this.headVx = this.headVy = this.headRot = this.headVRot = this.headSquash = 0;
    this.hitFaceUntil = 0;
    this.bossMaxHp = BASE_BOSS_HP;
    this.bossHp = BASE_BOSS_HP;
    this.koUntil = 0;
    this.koCount = 0;
    this.totalHits = 0;
    this.combo = 0;
    this.score = 0;
    this.shells.length = 0;
    this.marks.length = 0;
    this.confetti.length = 0;

    this.app.ammo.reset();
    this.app.ammo.infinite = false;
    this.app.weapon3d.setWeapon('tommy');
    this.app.ammo.onReload = (x, y) => {
      this.drum = TOMMY_MAG;
      this.app.sfx.reload();
      this.app.fx.text(x, y, performance.now(), 'DRUM FULL!', COLORS.pinch);
    };

    this.root = el('div', 'corner');
    this.root.appendChild(button('Menu', () => this.app.go('menu')));
    this.app.ui.appendChild(this.root);

    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('blur', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  exit(): void {
    this.root?.remove();
    this.app.fx.clear();
    this.app.ammo.onReload = (x, y) => {
      this.app.sfx.reload();
      this.app.fx.text(x, y, performance.now(), 'RELOADED!', COLORS.ammo);
    };
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('blur', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  private headGeom(now: number): { cx: number; cy: number; r: number } {
    const { w, h } = this.app;
    const sec = now * 0.001;
    const r = Math.min(w * 0.34, h * 0.33);
    const swayX = Math.sin(sec * 1.45) * Math.min(48, w * 0.045);
    const swayY = Math.cos(sec * 2.1) * Math.min(20, h * 0.022);
    return {
      cx: w * 0.5 + swayX + this.headOffX,
      cy: h * 0.45 + swayY + this.headOffY,
      r,
    };
  }

  private fireTommyRound(ax: number, ay: number, now: number): void {
    if (this.drum <= 0) {
      this.app.sfx.empty();
      this.app.fx.text(ax, ay - 28, now, 'RELOAD!', COLORS.empty);
      this.burstUntil = 0;
      return;
    }
    this.drum--;
    if (this.drum < 25 && this.app.ammo.ammo >= 6) this.app.ammo.ammo = 1;
    if (this.drum === 0) this.app.ammo.ammo = 0;

    const spread = 14;
    const sx = ax + (Math.random() - 0.5) * spread * 2;
    const sy = ay + (Math.random() - 0.5) * spread * 2;

    this.muzzleAt = now;
    this.gunRecoil = Math.min(1, this.gunRecoil + 0.65);
    this.barrelHeat = Math.min(1, this.barrelHeat + 0.08);
    this.app.sfx.tommyShot();
    this.app.weapon3d.triggerShot(now, 0.65);
    const { w, h } = this.app;
    const a3d = this.app.weapon3d.getAnchors(w, h);
    const gx = w * 0.66 + (ax - w * 0.5) * 0.22;
    const gy = h + 20 + (ay - h * 0.5) * 0.1;
    const mx = a3d ? a3d.muzzleX : gx - 96;
    const my = a3d ? a3d.muzzleY : gy - 196;
    const ex = a3d ? a3d.ejectX : gx - 2;
    const ey = a3d ? a3d.ejectY : gy - 118;
    this.app.fx.shot(sx, sy, now, mx, my);

    this.shells.push({
      x: ex,
      y: ey,
      vx: 165 + Math.random() * 150,
      vy: -(240 + Math.random() * 130),
      rot: Math.random() * Math.PI * 2,
      vRot: 12 + Math.random() * 14,
      born: now,
    });

    const head = this.headGeom(now);
    const dx = sx - head.cx;
    const dy = sy - head.cy;
    const nx = dx / (head.r * 0.92);
    const ny = dy / (head.r * 1.05);
    const hit = nx * nx + ny * ny <= 1;

    if (!hit) {
      this.app.fx.hit(sx, sy, now, 'miss');
      return;
    }

    this.totalHits++;
    this.combo = now - this.lastHitAt < 900 ? this.combo + 1 : 1;
    this.lastHitAt = now;
    this.score += 10 + Math.min(40, this.combo);

    const push = 420;
    this.headVx += -nx * push + (Math.random() - 0.5) * 140;
    this.headVy += -ny * push * 0.75 - 65;
    this.headVRot += nx * 4.5 + (Math.random() - 0.5) * 2.4;
    this.headSquash = Math.min(0.24, this.headSquash + 0.14);
    this.hitFaceUntil = now + 230;

    this.marks.push({
      ox: dx / head.r,
      oy: dy / head.r,
      born: now,
      kind: this.combo % 4 === 0 ? 'star' : 'splat',
    });
    if (this.marks.length > 26) this.marks.shift();

    this.app.fx.hit(sx, sy, now, this.combo % 5 === 0 ? 'head' : 'body', this.combo >= 5 && this.combo % 5 === 0 ? `×${this.combo}!` : undefined);
    this.app.fx.popTarget(sx, sy, 22, now, null, this.combo % 5 === 0);

    if (now - this.lastVoiceAt >= 185) {
      this.lastVoiceAt = now;
      this.app.sfx.tommyVoice(this.combo);
    }

    if (now >= this.koUntil) {
      this.bossHp = Math.max(0, this.bossHp - 1);
      if (this.bossHp === 0) {
        this.triggerKO(head.cx, head.cy, head.r, now);
      }
    }
  }

  private triggerKO(cx: number, cy: number, r: number, now: number): void {
    this.koUntil = now + KO_HOLD_MS;
    this.koCount++;
    this.score += 500;
    this.headVy -= 360;
    this.headVRot += (Math.random() < 0.5 ? -1 : 1) * 7.5;
    this.headSquash = 0.3;
    this.app.sfx.koSound();
    this.app.fx.text(cx, cy - r * 0.75, now, `K.O. #${this.koCount}! +500`, COLORS.pinch);

    const palette = ['#ffd426', '#ff3b30', '#2bc468', '#279af1', '#8c52ff', '#fffdf4'];
    for (let i = 0; i < 36; i++) {
      const a = (Math.PI * 2 * i) / 36 + (Math.random() - 0.5) * 0.25;
      const sp = 180 + Math.random() * 380;
      this.confetti.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 120,
        r: 6 + Math.random() * 6,
        color: palette[i % palette.length],
        born: now,
        life: 900 + Math.random() * 550,
      });
    }
  }

  update(dt: number, now: number, events: InputEvent[]): void {
    const { w, h, ammo } = this.app;

    if (this.koUntil > 0 && now >= this.koUntil && this.bossHp === 0) {
      this.bossMaxHp = BASE_BOSS_HP + this.koCount * 8;
      this.bossHp = this.bossMaxHp;
      this.marks.length = 0;
    }

    for (const e of events) {
      if (e.type === 'click') {
        if (ammo.clickAt(e.x, e.y)) {
          this.mouseDown = false;
          continue;
        }
        if (now >= this.nextBulletAt) {
          this.nextBulletAt = now + FIRE_RATE_MS;
          this.fireTommyRound(e.x, e.y, now);
        }
      } else if (e.type === 'fire' && !this.app.input.mouseMode) {
        this.burstUntil = Math.max(this.burstUntil, now + HAND_BURST_MS);
        if (now >= this.nextBulletAt) {
          this.nextBulletAt = now + FIRE_RATE_MS;
          this.fireTommyRound(e.x, e.y, now);
        }
      }
    }

    const aims = this.app.input.aims();
    const leadAim = aims[0] ?? null;
    const spraying = (now < this.burstUntil && !this.app.input.mouseMode) || this.mouseDown || this.spaceDown;
    if (spraying && leadAim && now >= this.nextBulletAt) {
      this.nextBulletAt = now + FIRE_RATE_MS;
      this.fireTommyRound(leadAim.x, leadAim.y, now);
    }

    ammo.update(dt, now, w, h);

    const stiff = 52;
    const damp = 7.5;
    this.headVx += (-stiff * this.headOffX - damp * this.headVx) * dt;
    this.headVy += (-stiff * this.headOffY - damp * this.headVy) * dt;
    this.headOffX += this.headVx * dt;
    this.headOffY += this.headVy * dt;
    this.headVRot += (-42 * this.headRot - 6.5 * this.headVRot) * dt;
    this.headRot += this.headVRot * dt;
    this.headSquash *= Math.exp(-12 * dt);
    this.gunRecoil *= Math.exp(-18 * dt);
    this.barrelHeat = Math.max(0, this.barrelHeat - dt * 0.32);

    this.shells = this.shells.filter((s) => now - s.born < 900);
    for (const s of this.shells) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 1200 * dt;
      s.rot += s.vRot * dt;
    }
    this.confetti = this.confetti.filter((c) => now - c.born < c.life);
    for (const c of this.confetti) {
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.vy += 520 * dt;
    }
    this.marks = this.marks.filter((m) => now - m.born < 950);
  }

  render(ctx: CanvasRenderingContext2D, now: number, dt: number): void {
    const { w, h, ammo } = this.app;
    const head = this.headGeom(now);
    const inKO = now < this.koUntil;
    const inHit = now < this.hitFaceUntil;

    // Comic halo pop behind giant head
    const glow = ctx.createRadialGradient(head.cx, head.cy, head.r * 0.25, head.cx, head.cy, head.r * 1.32);
    glow.addColorStop(0, inKO ? 'rgba(255, 212, 38, 0.38)' : inHit ? 'rgba(255, 59, 48, 0.3)' : 'rgba(255, 253, 244, 0.3)');
    glow.addColorStop(1, 'rgba(255, 253, 244, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(head.cx, head.cy, head.r * 1.32, 0, Math.PI * 2);
    ctx.fill();

    const sprite = inKO && ready(this.koImg)
      ? this.koImg
      : inHit && ready(this.hitImg)
        ? this.hitImg
        : this.aliveImg;

    if (ready(sprite)) {
      const koWobble = inKO ? Math.sin(now * 0.012) * 0.16 : 0;
      const sx = 1 + this.headSquash;
      const sy = 1 - this.headSquash * 0.7;
      const drawH = head.r * (inKO ? 2.45 : 2.15);
      const drawW = drawH * (sprite.naturalWidth / sprite.naturalHeight);

      ctx.save();
      ctx.translate(head.cx, head.cy);
      ctx.rotate(this.headRot + koWobble);
      ctx.scale(sx, sy);
      ctx.drawImage(sprite, -drawW / 2, -drawH / 2, drawW, drawH);

      for (const m of this.marks) {
        const a = 1 - (now - m.born) / 950;
        const mx = m.ox * head.r;
        const my = m.oy * head.r;
        ctx.fillStyle = m.kind === 'star' ? `rgba(255, 212, 38, ${a})` : `rgba(255, 59, 48, ${a * 0.8})`;
        ctx.strokeStyle = `rgba(27, 22, 38, ${a * 0.8})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(mx, my, m.kind === 'star' ? 9 * a + 3 : 7 * a + 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Comic confetti burst on KO
    for (const c of this.confetti) {
      const a = 1 - (now - c.born) / c.life;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = c.color;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 1.4;
      ctx.fillRect(c.x - c.r / 2, c.y - c.r / 2, c.r, c.r * 0.65);
      ctx.strokeRect(c.x - c.r / 2, c.y - c.r / 2, c.r, c.r * 0.65);
      ctx.restore();
    }

    // Spinning cartoon brass shell casings
    for (const s of this.shells) {
      const a = Math.max(0, 1 - (now - s.born) / 900);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      ctx.fillStyle = COLORS.pinch;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-7, -3.2, 14, 6.4, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e08b1a';
      ctx.fillRect(3, -2.2, 3, 4.4);
      ctx.restore();
    }

    const aims = this.app.input.aims();
    const slack = pickupGrabSlack(w, h);
    for (const p of ammo.pickups) {
      const inRange = aims.some((a) => Math.hypot(a.x - p.x, a.y - p.y) < p.r + slack);
      drawPickup(ctx, p, now, ammo.grabProgress.get(p.id) ?? 0, inRange);
    }

    const leadAim = aims[0] ?? { x: w / 2, y: h / 2 };
    if (this.app.weapon3d.available) {
      this.app.weapon3d.render(dt, now, w, h, leadAim.x, leadAim.y);
    } else {
      this.drawTommyGun(ctx, w, h, leadAim.x, leadAim.y, now);
    }

    const compact = w < 520;
    this.drawBossBar(ctx, w, inKO, compact);
    this.drawDrumHud(ctx, compact ? 44 : 64, h - (compact ? 102 : 122), compact);

    // Top-left Score + KOs badge
    const pad = compact ? 10 : 14;
    const scW = compact ? 104 : 140;
    drawComicCard(ctx, pad, pad, scW, compact ? 46 : 54);
    ctx.textAlign = 'left';
    ctx.font = `800 ${compact ? 16 : 19}px "Barlow Condensed", system-ui, sans-serif`;
    ctx.fillStyle = COLORS.text;
    ctx.fillText(`SCORE ${this.score}`, pad + 10, pad + (compact ? 20 : 23));
    ctx.font = `700 ${compact ? 11 : 12.5}px "Space Grotesk", system-ui, sans-serif`;
    ctx.fillStyle = COLORS.pinch;
    ctx.fillText(`KOs ${this.koCount}`, pad + 10, pad + (compact ? 37 : 42));

    // Top-right Hits + Combo badge
    const htW = compact ? 98 : 126;
    drawComicCard(ctx, w - htW - pad, pad, htW, this.combo >= 3 ? (compact ? 46 : 54) : (compact ? 34 : 38));
    ctx.textAlign = 'right';
    ctx.font = `800 ${compact ? 16 : 19}px "Barlow Condensed", system-ui, sans-serif`;
    ctx.fillStyle = COLORS.text;
    ctx.fillText(`HITS ${this.totalHits}`, w - pad - 10, pad + (compact ? 20 : 23));
    if (this.combo >= 3) {
      ctx.font = `700 ${compact ? 11 : 12.5}px "Space Grotesk", system-ui, sans-serif`;
      ctx.fillStyle = COLORS.pinch;
      ctx.fillText(`COMBO ×${this.combo}`, w - pad - 10, pad + (compact ? 37 : 42));
    }

    drawPointers(ctx, this.app, ammo);
  }

  /**
   * Detailed 3/4 first-person Thompson M1928 Tommy Gun viewmodel (lower-right FPS perspective)
   * with walnut buttstock & vertical foregrip, blued-steel receiver, oversized 50-round circular
   * drum magazine, finned cooling barrel (glows red-hot during spray), Cutts compensator & fiery flash.
   */
  private drawTommyGun(ctx: CanvasRenderingContext2D, w: number, h: number, ax: number, ay: number, now: number): void {
    const gx = w * 0.66 + (ax - w * 0.5) * 0.22;
    const gy = h + 20 + (ay - h * 0.5) * 0.1;
    const aimAng = Math.max(-0.34, Math.min(0.26, ((ax - w * 0.5) / Math.max(300, w)) * 0.48));
    const kick = this.gunRecoil * 16;
    const jitter = now - this.muzzleAt < 65 ? (Math.random() - 0.5) * 3.5 : 0;

    ctx.save();
    ctx.translate(gx + jitter, gy);
    ctx.rotate(aimAng - this.gunRecoil * 0.08);
    ctx.translate(kick * 0.65, kick);

    // --- RICH DARK WALNUT BUTTSTOCK & REAR PISTOL GRIP ---
    const woodGrad = ctx.createLinearGradient(0, -70, 90, 30);
    woodGrad.addColorStop(0, '#6e3d1e');
    woodGrad.addColorStop(0.5, '#8c512b');
    woodGrad.addColorStop(1, '#4c2812');
    ctx.fillStyle = woodGrad;
    ctx.beginPath();
    ctx.moveTo(16, -80);
    ctx.lineTo(52, -70);
    ctx.lineTo(106, 26);
    ctx.lineTo(44, 30);
    ctx.lineTo(8, -50);
    ctx.closePath();
    ctx.fill();
    // Subtle wood grain sheen
    ctx.strokeStyle = 'rgba(255, 210, 165, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(32, -62);
    ctx.lineTo(74, 14);
    ctx.stroke();

    // --- ICONIC OVERSIZED 50-ROUND STEEL DRUM MAGAZINE (mounted sideways under receiver) ---
    ctx.save();
    ctx.translate(-32, -102);
    ctx.rotate(-0.62);
    // Drum outer rim (3D thickness cylinder)
    ctx.fillStyle = '#14171d';
    ctx.beginPath();
    ctx.ellipse(6, 5, 42, 34, 0, 0, Math.PI * 2);
    ctx.fill();
    // Drum steel front/side face
    const drumGrad = ctx.createRadialGradient(-8, -8, 4, 0, 0, 42);
    drumGrad.addColorStop(0, '#464e5e');
    drumGrad.addColorStop(0.65, '#262b35');
    drumGrad.addColorStop(1, '#171a21');
    ctx.fillStyle = drumGrad;
    ctx.strokeStyle = '#535c6e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 41, 33, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Stamped concentric drum groove + winding key hub
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 27, 21, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#596375';
    ctx.beginPath();
    ctx.ellipse(0, 0, 10, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1b1f27';
    ctx.fillRect(-7, -2, 14, 4);
    ctx.restore();

    // --- WALNUT VERTICAL FOREGRIP (classic Chicago Typewriter grip!) ---
    ctx.fillStyle = '#754121';
    ctx.beginPath();
    ctx.moveTo(-64, -142);
    ctx.lineTo(-48, -148);
    ctx.lineTo(-42, -104);
    ctx.lineTo(-60, -98);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#995b33';
    ctx.fillRect(-58, -140, 5, 36);

    // --- FINNED BLUED-STEEL BARREL (glows hot orange on sustained spray!) ---
    ctx.save();
    ctx.translate(-56, -154);
    ctx.rotate(-0.62);
    // Main barrel tube
    ctx.fillStyle = '#252a34';
    ctx.fillRect(-7, -72, 14, 78);
    ctx.fillStyle = '#4f5869';
    ctx.fillRect(-4, -70, 4, 74);

    // 10 machined radial cooling fins
    const finColor = this.barrelHeat > 0.12
      ? `rgb(${Math.round(78 + this.barrelHeat * 177)}, ${Math.round(86 + this.barrelHeat * 30)}, ${Math.round(104 - this.barrelHeat * 78)})`
      : '#3e4656';
    ctx.fillStyle = finColor;
    for (let y = -58; y <= -8; y += 5.5) {
      ctx.fillRect(-10.5, y, 21, 2.8);
    }

    // Slotted Cutts Compensator muzzle brake
    ctx.fillStyle = '#1b1f27';
    ctx.fillRect(-9.5, -86, 19, 18);
    ctx.fillStyle = '#4e586b';
    ctx.fillRect(-6, -84, 4, 14);
    // Compensator gas ports
    ctx.fillStyle = '#0d0f13';
    ctx.fillRect(-4, -82, 8, 2.5);
    ctx.fillRect(-4, -76, 8, 2.5);
    // Front blade sight
    ctx.fillStyle = '#15181f';
    ctx.fillRect(-1.8, -90, 3.6, 8);
    ctx.restore();

    // --- SQUARE BLUED-STEEL RECEIVER (3/4 top + left side planes) ---
    // Left flank
    ctx.fillStyle = '#272c36';
    ctx.beginPath();
    ctx.moveTo(-64, -152);
    ctx.lineTo(-48, -162);
    ctx.lineTo(30, -84);
    ctx.lineTo(14, -72);
    ctx.closePath();
    ctx.fill();

    // Top flat plane (metallic brushed sheen)
    const recTop = ctx.createLinearGradient(-48, -166, 44, -80);
    recTop.addColorStop(0, '#6a7487');
    recTop.addColorStop(0.5, '#4b5363');
    recTop.addColorStop(1, '#313744');
    ctx.fillStyle = recTop;
    ctx.beginPath();
    ctx.moveTo(-48, -162);
    ctx.lineTo(-28, -168);
    ctx.lineTo(48, -92);
    ctx.lineTo(30, -84);
    ctx.closePath();
    ctx.fill();

    // Top-mounted knurled bolt actuator knob (classic M1928 detail!)
    ctx.fillStyle = '#1d2129';
    ctx.strokeStyle = '#6e788a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(-8, -134, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Rear Lyman adjustable peep sight ears
    ctx.fillStyle = '#181b22';
    ctx.fillRect(24, -104, 16, 12);
    ctx.strokeStyle = '#5c6578';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(24, -104, 16, 12);
    ctx.fillStyle = '#0d0f13';
    ctx.beginPath();
    ctx.arc(32, -98, 3, 0, Math.PI * 2);
    ctx.fill();

    // --- FIERY MULTI-PORT MUZZLE FLASH FROM CUTTS COMPENSATOR ---
    if (now - this.muzzleAt < 58) {
      ctx.save();
      ctx.translate(-104, -220);
      ctx.rotate(-0.62);
      const mg = ctx.createRadialGradient(0, -16, 4, 0, -24, 68);
      mg.addColorStop(0, 'rgba(255, 250, 215, 0.96)');
      mg.addColorStop(0.38, 'rgba(255, 145, 32, 0.82)');
      mg.addColorStop(1, 'rgba(255, 70, 12, 0)');
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(0, -20, 68, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffbe3d';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-28, -24);
      ctx.lineTo(-9, -20);
      ctx.lineTo(-18, -62);
      ctx.lineTo(0, -40);
      ctx.lineTo(18, -64);
      ctx.lineTo(9, -20);
      ctx.lineTo(28, -24);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#fffef2';
      ctx.beginPath();
      ctx.arc(0, -14, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawBossBar(ctx: CanvasRenderingContext2D, w: number, inKO: boolean, compact = false): void {
    const bw = compact ? Math.min(280, w - 28) : Math.min(340, Math.max(170, w - 340));
    const bh = compact ? 16 : 20;
    const bx = (w - bw) / 2;
    const by = compact ? 64 : 16;
    const frac = this.bossMaxHp > 0 ? this.bossHp / this.bossMaxHp : 0;

    drawComicCard(ctx, bx, by, bw, bh, 'rgba(20, 22, 27, 0.88)', 8);

    ctx.save();
    if (frac > 0) {
      ctx.fillStyle = inKO ? COLORS.pinch : COLORS.red;
      ctx.beginPath();
      ctx.roundRect(bx + 3, by + 3, Math.max(10, (bw - 6) * frac), bh - 6, 5);
      ctx.fill();
    }
    const label = inKO ? 'KNOCKED OUT' : `BIG HEAD  ${this.bossHp}/${this.bossMaxHp}`;
    ctx.font = `800 ${compact ? 12 : 13}px "Barlow Condensed", system-ui, sans-serif`;
    const tw = ctx.measureText(label).width + 16;
    drawComicCard(ctx, w / 2 - tw / 2, by + bh + 5, tw, compact ? 19 : 21, inKO ? COLORS.pinch : 'rgba(20, 22, 27, 0.86)', 6);
    ctx.fillStyle = inKO ? COLORS.ink : COLORS.text;
    ctx.textAlign = 'center';
    ctx.fillText(label, w / 2, by + bh + (compact ? 19 : 21));
    ctx.restore();
  }

  private drawDrumHud(ctx: CanvasRenderingContext2D, cx: number, cy: number, compact = false): void {
    const r = compact ? 28 : 35;
    ctx.save();
    ctx.fillStyle = this.drum === 0 ? 'rgba(68, 20, 18, 0.92)' : 'rgba(20, 22, 27, 0.88)';
    ctx.strokeStyle = this.drum === 0 ? COLORS.empty : 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const pips = 25;
    const lit = Math.ceil((this.drum / TOMMY_MAG) * pips);
    for (let i = 0; i < pips; i++) {
      const a = -Math.PI / 2 + (i / pips) * Math.PI * 2;
      ctx.fillStyle = i < lit ? '#e6b83a' : 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * (r - (compact ? 6 : 8)), cy + Math.sin(a) * (r - (compact ? 6 : 8)), compact ? 1.8 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = this.drum === 0 ? '#ff6b57' : COLORS.text;
    ctx.font = `800 ${compact ? 18 : 22}px "Barlow Condensed", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(`${this.drum}`, cx, cy + (compact ? 6 : 8));

    const lbl = this.drum === 0 ? 'RELOAD' : 'DRUM';
    ctx.font = `800 ${compact ? 10.5 : 12}px "Barlow Condensed", system-ui, sans-serif`;
    const tw = ctx.measureText(lbl).width + 12;
    drawComicCard(ctx, cx - tw / 2, cy + r - 3, tw, compact ? 17 : 19, this.drum === 0 ? COLORS.red : 'rgba(20, 22, 27, 0.9)', 5);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(lbl, cx, cy + r + (compact ? 9 : 10));
    ctx.restore();
  }

  status(): string {
    if (!this.app.tracker || this.app.input.mouseMode) {
      return this.drum === 0 ? 'Tap ammo to reload!' : 'Hold to spray!';
    }
    if (this.drum === 0) return 'Pinch ammo to reload!';
    return `${trackerStatus(this.app, null)} · Flick to spray`;
  }
}
