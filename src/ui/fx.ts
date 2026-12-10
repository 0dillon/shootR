// Visual effects and shared drawing helpers (canvas 2D, CSS-pixel space).
// Modern indoor shooting range + detailed 3/4 FPS weapon viewmodel —
// zero per-frame shadowBlur so MediaPipe hand tracking stays at full FPS.

import type { Pickup } from '../game/ammo';
import type { HitZone } from '../game/hitzones';

export const COLORS = {
  ink: '#17181c',
  cream: '#f7f7f4',
  butter: '#fff3d1',
  bg: '#24272e',
  grid: '#383c47',
  red: '#ef5323',
  ready: '#ef5323',
  empty: '#e53935',
  idle: '#8c92a0',
  pinch: '#f2b729',
  green: '#27ae60',
  text: '#f5f5f2',
  dim: '#9ca3b0',
  target: '#f5f5f2',
  targetRing: '#ef5323',
  ammo: '#3b82f6',
};

interface Marker {
  x: number;
  y: number;
  born: number;
  kind: HitZone | 'shot';
  label?: string;
}
interface Tracer {
  x: number;
  y: number;
  ox?: number;
  oy?: number;
  born: number;
}
interface FloatText {
  x: number;
  y: number;
  born: number;
  text: string;
  color: string;
}
interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  born: number;
  life: number;
}
interface SmokePuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  born: number;
  life: number;
}
interface Shell {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  born: number;
}
interface PoppedFace {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  spin: number;
  born: number;
  img: HTMLImageElement;
}

/** Clean modern matte-graphite HUD card (crisp on both range backdrop and live camera). */
export function drawComicCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill = 'rgba(20, 22, 27, 0.84)',
  radius = 10,
): void {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export class Fx {
  private markers: Marker[] = [];
  private tracers: Tracer[] = [];
  private texts: FloatText[] = [];
  private particles: Particle[] = [];
  private smokes: SmokePuff[] = [];
  private shells: Shell[] = [];
  private popped: PoppedFace[] = [];
  private shake = 0;
  lastShotAt = -Infinity;
  flash = 0;
  flashColor = '239,83,35';

  shot(x: number, y: number, now: number, ox?: number, oy?: number): void {
    this.tracers.push({ x, y, ox, oy, born: now });
    this.lastShotAt = now;
    this.shake = Math.min(13, this.shake + 6.5);
    if (ox !== undefined && oy !== undefined) {
      this.puff(ox, oy - 6, now, 10);
    }
    this.puff(x, y, now, 7);
  }
  puff(x: number, y: number, now: number, r = 9): void {
    for (let i = 0; i < 2; i++) {
      this.smokes.push({
        x: x + (Math.random() - 0.5) * 12,
        y: y + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 28,
        vy: -42 - Math.random() * 42,
        r: r + Math.random() * 5,
        born: now,
        life: 360 + Math.random() * 180,
      });
    }
    if (this.smokes.length > 26) this.smokes.splice(0, this.smokes.length - 26);
  }
  ejectShell(x: number, y: number, now: number): void {
    this.shells.push({
      x,
      y,
      vx: 165 + Math.random() * 150,
      vy: -(240 + Math.random() * 120),
      rot: Math.random() * Math.PI * 2,
      vRot: 12 + Math.random() * 13,
      born: now,
    });
  }
  hit(x: number, y: number, now: number, kind: HitZone, label?: string): void {
    this.markers.push({ x, y, born: now, kind, label });
  }
  text(x: number, y: number, now: number, text: string, color = COLORS.pinch): void {
    this.texts.push({ x, y, born: now, text, color });
  }
  hurt(): void {
    this.flash = 1;
    this.flashColor = '229,57,53';
    this.shake = Math.min(18, this.shake + 10);
  }
  popTarget(x: number, y: number, r: number, now: number, img: HTMLImageElement | null, bullseye = false): void {
    if (img && img.complete && img.naturalWidth > 0) {
      this.popped.push({
        x,
        y,
        vx: (Math.random() - 0.5) * 260,
        vy: -160 - Math.random() * 140,
        r,
        spin: (Math.random() < 0.5 ? -1 : 1) * (6 + Math.random() * 5),
        born: now,
        img,
      });
    }
    const count = bullseye ? 18 : 11;
    const palette = bullseye ? ['#f2b729', '#ef5323', '#ffffff', '#ff9838'] : ['#ef5323', '#f2b729', '#ffffff'];
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const sp = 140 + Math.random() * (bullseye ? 320 : 220);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40,
        r: 2.8 + Math.random() * 3.8,
        color: palette[i % palette.length],
        born: now,
        life: 320 + Math.random() * 220,
      });
    }
  }
  clear(): void {
    this.markers.length = this.tracers.length = this.texts.length = this.particles.length = this.smokes.length = this.shells.length = this.popped.length = 0;
  }

  /** Returns the current screen-shake offset; call once per frame. */
  shakeOffset(dt: number): [number, number] {
    this.shake *= Math.pow(0.0005, dt);
    if (this.shake < 0.3) this.shake = 0;
    return [(Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake];
  }

  render(ctx: CanvasRenderingContext2D, now: number, w: number, h: number, dt: number): void {
    this.popped = this.popped.filter((p) => now - p.born < 420);
    for (const p of this.popped) {
      const age = (now - p.born) / 420;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 680 * dt;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - age);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin * age);
      const scale = 1 + age * 0.25;
      ctx.scale(scale, scale);
      drawFaceCircle(ctx, p.img, 0, 0, p.r, true);
      ctx.restore();
    }

    // Translucent drifting gunpowder smoke wisps
    this.smokes = this.smokes.filter((s) => now - s.born < s.life);
    for (const s of this.smokes) {
      const p = (now - s.born) / s.life;
      const a = (1 - p) * 0.28;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      const rad = s.r * (0.7 + p * 1.4);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = '#d4d8e0';
      ctx.beginPath();
      ctx.arc(s.x, s.y, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Spinning brass shell casings
    this.shells = this.shells.filter((s) => now - s.born < 850);
    for (const s of this.shells) {
      const a = Math.max(0, 1 - (now - s.born) / 850);
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 1200 * dt;
      s.rot += s.vRot * dt;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      ctx.fillStyle = '#e6b83a';
      ctx.fillRect(-6, -2.4, 12, 4.8);
      ctx.fillStyle = '#a87616';
      ctx.fillRect(3, -2.4, 3, 4.8);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(-5, -1.6, 8, 1.2);
      ctx.restore();
    }

    // Impact sparks
    this.particles = this.particles.filter((p) => now - p.born < p.life);
    for (const p of this.particles) {
      const a = 1 - (now - p.born) / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 540 * dt;
      ctx.fillStyle = p.color;
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Sleek supersonic bullet tracers originating from exact 3D barrel muzzle
    this.tracers = this.tracers.filter((t) => now - t.born < 85);
    for (const t of this.tracers) {
      const p = (now - t.born) / 85;
      const a = 1 - p;
      const ox = t.ox ?? w * 0.68;
      const oy = t.oy ?? h - 110;
      const sx = ox + (t.x - ox) * Math.min(0.82, p * 1.6);
      const sy = oy + (t.y - oy) * Math.min(0.82, p * 1.6);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(255, 165, 65, ${a * 0.42})`;
      ctx.lineWidth = 3.2 * a + 0.8;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(t.x, t.y);
      ctx.stroke();

      ctx.strokeStyle = `rgba(255, 250, 232, ${a * 0.92})`;
      ctx.lineWidth = 1.3 * a + 0.5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(t.x, t.y);
      ctx.stroke();

      // Subtle hot spark impact flash
      ctx.fillStyle = `rgba(255, 240, 195, ${a * 0.85})`;
      ctx.beginPath();
      ctx.arc(t.x, t.y, 6 * a + 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Crisp hit markers + bold score callouts
    this.markers = this.markers.filter((m) => now - m.born < 620);
    for (const m of this.markers) {
      const p = (now - m.born) / 620;
      const a = 1 - p;
      const s = 11 + p * 6;
      const fillCol = m.kind === 'head' ? '#f2b729' : m.kind === 'body' ? '#ffffff' : '#9aa3b2';
      ctx.save();
      ctx.globalAlpha = a;
      ctx.lineCap = 'round';
      const drawMark = () => {
        if (m.kind === 'miss') {
          ctx.beginPath();
          ctx.arc(m.x, m.y, s * 0.45, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.beginPath();
          for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            ctx.moveTo(m.x + dx * s * 0.36, m.y + dy * s * 0.36);
            ctx.lineTo(m.x + dx * s, m.y + dy * s);
          }
          ctx.stroke();
        }
      };
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.lineWidth = m.kind === 'head' ? 6 : 4.5;
      drawMark();
      ctx.strokeStyle = fillCol;
      ctx.lineWidth = m.kind === 'head' ? 3 : 2.2;
      drawMark();

      if (m.label) {
        const pop = p < 0.16 ? 0.72 + (p / 0.16) * 0.44 : 1.16 - Math.min(0.16, (p - 0.16) * 0.4);
        ctx.translate(m.x, m.y - s - 12 - p * 26);
        ctx.scale(pop, pop);
        ctx.font = '800 22px "Barlow Condensed", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 4.5;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(12, 14, 18, 0.88)';
        ctx.strokeText(m.label, 0, 0);
        ctx.fillStyle = fillCol;
        ctx.fillText(m.label, 0, 0);
      }
      ctx.restore();
    }

    // Floating announcements
    this.texts = this.texts.filter((t) => now - t.born < 950);
    for (const t of this.texts) {
      const k = (now - t.born) / 950;
      const a = 1 - k;
      const pop = k < 0.15 ? 0.72 + (k / 0.15) * 0.4 : 1.12 - Math.min(0.12, (k - 0.15) * 0.3);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(t.x, t.y - k * 42);
      ctx.scale(pop, pop);
      ctx.textAlign = 'center';
      ctx.font = '800 26px "Barlow Condensed", system-ui, sans-serif';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(12, 14, 18, 0.88)';
      ctx.strokeText(t.text, 0, 0);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, 0, 0);
      ctx.restore();
    }

    if (this.flash > 0) {
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.7);
      g.addColorStop(0, `rgba(${this.flashColor},0)`);
      g.addColorStop(1, `rgba(${this.flashColor},${0.5 * this.flash})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      this.flash = Math.max(0, this.flash - dt * 2.5);
    }
  }
}

export function drawFaceCircle(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, r: number, hitFlash = false): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const side = Math.min(iw, ih) * 0.62;
  const sx = (iw - side) * 0.5;
  const sy = ih * 0.16;
  ctx.drawImage(img, sx, sy, side, side, x - r, y - r, r * 2, r * 2);
  if (hitFlash) {
    ctx.fillStyle = 'rgba(239, 83, 35, 0.45)';
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();
}

/** Crisp tactical iron-sight reticle with subtle recoil bloom. */
export function drawCrosshair(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, size = 22, bloom = 0): void {
  const s = size + bloom * 10;
  ctx.save();
  ctx.lineCap = 'round';
  const seg = (lw: number, c: string) => {
    ctx.strokeStyle = c;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(x, y, s * 0.54, 0, Math.PI * 2);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(x + dx * s * 0.34, y + dy * s * 0.34);
      ctx.lineTo(x + dx * s * 1.02, y + dy * s * 1.02);
    }
    ctx.stroke();
  };
  seg(5, 'rgba(10, 12, 16, 0.78)');
  seg(2.2, color);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawPinchCursor(ctx: CanvasRenderingContext2D, x: number, y: number, active: boolean, progress = 0): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(10, 12, 16, 0.75)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(x, y, active ? 16 : 18, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = active ? COLORS.pinch : 'rgba(242,183,41,0.55)';
  ctx.lineWidth = active ? 3 : 2;
  ctx.beginPath();
  ctx.arc(x, y, active ? 16 : 18, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = COLORS.pinch;
  ctx.beginPath();
  ctx.arc(x, y, 3, 0, Math.PI * 2);
  ctx.fill();
  if (progress > 0) {
    ctx.strokeStyle = COLORS.red;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(x, y, 24, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/** Crisp floating speedloader / ammo drum pickup. */
export function drawPickup(ctx: CanvasRenderingContext2D, p: Pickup, now: number, progress: number, inRange = false): void {
  const bob = Math.sin((now - p.born) / 280) * 4;
  const spin = now * 0.0022;
  ctx.save();
  ctx.translate(p.x, p.y + bob);

  // Dark steel cylinder disc
  ctx.fillStyle = inRange ? 'rgba(44, 34, 14, 0.92)' : 'rgba(20, 24, 32, 0.9)';
  ctx.strokeStyle = inRange ? COLORS.pinch : COLORS.ammo;
  ctx.lineWidth = inRange ? 3 : 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, p.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Rotating orbital dashes
  ctx.save();
  ctx.rotate(spin);
  ctx.strokeStyle = inRange ? 'rgba(242, 183, 41, 0.75)' : 'rgba(59, 130, 246, 0.55)';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([7, 7]);
  ctx.beginPath();
  ctx.arc(0, 0, p.r + 6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // 6 brass cartridge primers inside the speedloader
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + spin * 0.35;
    const rx = Math.cos(a) * p.r * 0.46;
    const ry = Math.sin(a) * p.r * 0.46;
    ctx.fillStyle = '#e6b83a';
    ctx.beginPath();
    ctx.arc(rx, ry, p.r * 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b88218';
    ctx.beginPath();
    ctx.arc(rx, ry, p.r * 0.06, 0, Math.PI * 2);
    ctx.fill();
  }

  if (progress > 0) {
    ctx.strokeStyle = COLORS.red;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, p.r + 10, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2);
    ctx.stroke();
  }

  const tag = inRange ? 'PINCH' : 'AMMO';
  ctx.font = '800 13px "Barlow Condensed", system-ui, sans-serif';
  const tw = ctx.measureText(tag).width + 14;
  ctx.fillStyle = inRange ? COLORS.pinch : 'rgba(20, 22, 27, 0.88)';
  ctx.beginPath();
  ctx.roundRect(-tw / 2, p.r + 9, tw, 19, 5);
  ctx.fill();
  ctx.fillStyle = inRange ? COLORS.ink : '#f5f5f2';
  ctx.textAlign = 'center';
  ctx.fillText(tag, 0, p.r + 23);
  ctx.restore();
}

/** Exact muzzle & ejection-port anchor for the 3/4 FPS pistol viewmodel. */
export function sidearmAnchors(w: number, h: number, ax: number, ay: number): { muzzleX: number; muzzleY: number; ejectX: number; ejectY: number } {
  const bx = w * 0.65 + (ax - w * 0.5) * 0.24;
  const by = h + 16 + (ay - h * 0.5) * 0.1;
  return {
    muzzleX: bx - 54,
    muzzleY: by - 165,
    ejectX: bx - 10,
    ejectY: by - 122,
  };
}

/**
 * Detailed 3/4 first-person tactical pistol viewmodel (lower-right FPS perspective)
 * with reciprocating steel slide blowback, ejection port, serrations, iron sights,
 * trigger guard, checkered grip, and realistic multi-layer fiery muzzle flash.
 */
export function drawSidearm(ctx: CanvasRenderingContext2D, w: number, h: number, ax: number, ay: number, lastShotAt: number, now: number): void {
  const bx = w * 0.65 + (ax - w * 0.5) * 0.24;
  const by = h + 16 + (ay - h * 0.5) * 0.1;
  const aimAng = Math.max(-0.34, Math.min(0.28, (ax - w * 0.5) / Math.max(300, w) * 0.52));
  const shotAge = now - lastShotAt;
  const recoil = shotAge >= 0 && shotAge < 155 ? Math.sin((1 - shotAge / 155) * Math.PI * 0.5) : 0;
  const blowback = shotAge >= 0 && shotAge < 95 ? Math.sin((1 - shotAge / 95) * Math.PI) : 0;

  ctx.save();
  ctx.translate(bx, by);
  ctx.rotate(aimAng - recoil * 0.14);
  ctx.translate(recoil * 9, recoil * 18);

  // Subtle ambient shadow under grip
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.beginPath();
  ctx.ellipse(22, -26, 46, 22, -0.35, 0, Math.PI * 2);
  ctx.fill();

  // --- LOWER POLYMER FRAME & TEXTURED GRIP ---
  // Grip body (angled down-right in 3/4 perspective)
  ctx.fillStyle = '#1d2026';
  ctx.beginPath();
  ctx.moveTo(-6, -86);
  ctx.lineTo(36, -68);
  ctx.lineTo(68, 22);
  ctx.lineTo(14, 24);
  ctx.lineTo(-10, -56);
  ctx.closePath();
  ctx.fill();

  // Grip side bevel highlight + stippled texture lines
  ctx.fillStyle = '#2a2f38';
  ctx.beginPath();
  ctx.moveTo(4, -76);
  ctx.lineTo(31, -64);
  ctx.lineTo(54, 6);
  ctx.lineTo(24, 8);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(10 + i * 3.5, -66 + i * 11);
    ctx.lineTo(31 + i * 3.5, -57 + i * 11);
    ctx.stroke();
  }

  // Trigger guard & curved steel trigger
  ctx.strokeStyle = '#232730';
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-36, -110);
  ctx.lineTo(-34, -84);
  ctx.lineTo(-4, -72);
  ctx.stroke();
  ctx.strokeStyle = '#6c7585';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-14, -92);
  ctx.quadraticCurveTo(-20, -82, -12, -77);
  ctx.stroke();

  // Lower dust cover & Picatinny tactical rail
  ctx.fillStyle = '#252932';
  ctx.beginPath();
  ctx.moveTo(-66, -150);
  ctx.lineTo(-42, -154);
  ctx.lineTo(8, -96);
  ctx.lineTo(-22, -88);
  ctx.closePath();
  ctx.fill();
  // Rail slots
  ctx.fillStyle = '#14161b';
  for (let i = 0; i < 3; i++) {
    ctx.fillRect(-58 + i * 8, -142 + i * 7, 5, 3);
  }

  // Exposed stainless barrel chamber (visible when slide blows back!)
  ctx.fillStyle = '#adb7c6';
  ctx.beginPath();
  ctx.moveTo(-64, -162);
  ctx.lineTo(-42, -168);
  ctx.lineTo(-10, -130);
  ctx.lineTo(-32, -124);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#dfe6f0';
  ctx.beginPath();
  ctx.moveTo(-56, -161);
  ctx.lineTo(-44, -165);
  ctx.lineTo(-16, -132);
  ctx.lineTo(-28, -128);
  ctx.closePath();
  ctx.fill();

  // --- RECIPROCATING BRUSHED-STEEL SLIDE (kicks back along barrel vector!) ---
  const slideDx = blowback * 15;
  const slideDy = blowback * 19;
  ctx.save();
  ctx.translate(slideDx, slideDy);

  // Slide left/side flank (dark gunmetal)
  const flankGrad = ctx.createLinearGradient(-70, -165, 25, -80);
  flankGrad.addColorStop(0, '#363c47');
  flankGrad.addColorStop(0.5, '#474f5e');
  flankGrad.addColorStop(1, '#2a2f38');
  ctx.fillStyle = flankGrad;
  ctx.beginPath();
  ctx.moveTo(-68, -158);
  ctx.lineTo(-56, -172);
  ctx.lineTo(20, -98);
  ctx.lineTo(8, -80);
  ctx.closePath();
  ctx.fill();

  // Slide top flat plane (bright brushed metallic sheen)
  const topGrad = ctx.createLinearGradient(-56, -176, 36, -92);
  topGrad.addColorStop(0, '#7c8699');
  topGrad.addColorStop(0.45, '#596272');
  topGrad.addColorStop(1, '#444b59');
  ctx.fillStyle = topGrad;
  ctx.beginPath();
  ctx.moveTo(-56, -172);
  ctx.lineTo(-38, -178);
  ctx.lineTo(38, -104);
  ctx.lineTo(20, -98);
  ctx.closePath();
  ctx.fill();

  // Rear slide face (closest to viewer's eye)
  ctx.fillStyle = '#252932';
  ctx.beginPath();
  ctx.moveTo(20, -98);
  ctx.lineTo(38, -104);
  ctx.lineTo(34, -84);
  ctx.lineTo(8, -80);
  ctx.closePath();
  ctx.fill();

  // Dark ejection port cutout on top-right of slide
  ctx.fillStyle = '#13151a';
  ctx.beginPath();
  ctx.moveTo(-26, -148);
  ctx.lineTo(-14, -152);
  ctx.lineTo(2, -136);
  ctx.lineTo(-10, -132);
  ctx.closePath();
  ctx.fill();
  // Polished brass/chrome chamber glimpse inside port
  ctx.fillStyle = '#9aa5b5';
  ctx.beginPath();
  ctx.moveTo(-22, -145);
  ctx.lineTo(-14, -148);
  ctx.lineTo(-4, -138);
  ctx.lineTo(-12, -135);
  ctx.closePath();
  ctx.fill();

  // Machined rear slide serrations (6 crisp grooves)
  ctx.strokeStyle = 'rgba(12, 14, 18, 0.72)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    const sx = -10 + i * 5.2;
    const sy = -114 + i * 5.2;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx - 9, sy + 12);
    ctx.stroke();
  }

  // Crisp 3-dot tactical iron sights!
  // Rear sight notch (left + right posts with glowing white dots)
  ctx.fillStyle = '#15171c';
  ctx.fillRect(15, -106, 7, 7);
  ctx.fillRect(28, -110, 7, 7);
  ctx.fillStyle = '#f5f5f2';
  ctx.beginPath();
  ctx.arc(18.5, -102.5, 1.7, 0, Math.PI * 2);
  ctx.arc(31.5, -106.5, 1.7, 0, Math.PI * 2);
  ctx.fill();
  // Front sight post with bright range-orange dot
  ctx.fillStyle = '#15171c';
  ctx.fillRect(-49, -177, 5, 7);
  ctx.fillStyle = COLORS.red;
  ctx.beginPath();
  ctx.arc(-46.5, -174.5, 1.8, 0, Math.PI * 2);
  ctx.fill();

  // Crisp metallic chamfer edge highlight
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-56, -172);
  ctx.lineTo(20, -98);
  ctx.stroke();

  ctx.restore(); // end slide

  // --- REALISTIC MULTI-LAYER FIERY MUZZLE FLASH (55 ms) ---
  if (shotAge >= 0 && shotAge < 60) {
    const f = 1 - shotAge / 60;
    ctx.save();
    ctx.translate(-56, -172);
    ctx.rotate(-0.62);
    // Outer warm flame glow
    const mg = ctx.createRadialGradient(0, -18, 2, 0, -24, 58 * f + 12);
    mg.addColorStop(0, `rgba(255, 245, 200, ${0.95 * f})`);
    mg.addColorStop(0.4, `rgba(255, 145, 35, ${0.75 * f})`);
    mg.addColorStop(1, 'rgba(255, 80, 15, 0)');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(0, -22, 58 * f + 12, 0, Math.PI * 2);
    ctx.fill();

    // Jagged hot-amber flame petals
    ctx.fillStyle = `rgba(255, 195, 65, ${f})`;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-22 * f, -22);
    ctx.lineTo(-8, -18);
    ctx.lineTo(-14 * f, -52);
    ctx.lineTo(0, -34);
    ctx.lineTo(14 * f, -54);
    ctx.lineTo(8, -18);
    ctx.lineTo(22 * f, -22);
    ctx.closePath();
    ctx.fill();

    // White-hot ignition core
    ctx.fillStyle = `rgba(255, 255, 245, ${f})`;
    ctx.beginPath();
    ctx.arc(0, -14, 10 * f + 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}

/** Refined covert spy-base underground firing range backdrop (armored acoustic bays, overhead trolley tracks, ballistic dividers, stenciled range markers, bench mat). */
export function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, now = performance.now()): void {
  const benchY = h * 0.78;
  const backWallY = h * 0.62;
  const ceilH = 34;

  // 1. Matte architectural concrete & acoustic-baffle backstop wall
  const wall = ctx.createLinearGradient(0, ceilH, 0, backWallY);
  wall.addColorStop(0, '#191c23');
  wall.addColorStop(0.45, '#252933');
  wall.addColorStop(1, '#2f3440');
  ctx.fillStyle = wall;
  ctx.fillRect(0, ceilH, w, backWallY - ceilH);

  // Subtle recessed armored wall panels + horizontal steel cross-beam
  const cols = 6;
  const colW = w / cols;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < cols; i++) {
    const x = colW * i;
    ctx.moveTo(x, ceilH);
    ctx.lineTo(x, backWallY);
  }
  ctx.stroke();

  // Horizontal steel reinforcement band across upper wall with subtle rivets
  const beamY = ceilH + (backWallY - ceilH) * 0.22;
  ctx.fillStyle = 'rgba(14, 16, 21, 0.42)';
  ctx.fillRect(0, beamY, w, 12);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.fillRect(0, beamY + 12, w, 1);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
  for (let i = 0; i < cols; i++) {
    const rx = colW * i + 14;
    const rx2 = colW * (i + 1) - 14;
    ctx.beginPath();
    ctx.arc(rx, beamY + 6, 1.5, 0, Math.PI * 2);
    ctx.arc(rx2, beamY + 6, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Lower sloped steel bullet-trap deflector apron along base of backstop
  const trapH = Math.max(24, (backWallY - ceilH) * 0.14);
  const trapGrad = ctx.createLinearGradient(0, backWallY - trapH, 0, backWallY);
  trapGrad.addColorStop(0, '#1e2129');
  trapGrad.addColorStop(1, '#14161c');
  ctx.fillStyle = trapGrad;
  ctx.fillRect(0, backWallY - trapH, w, trapH);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fillRect(0, backWallY - trapH, w, 1.5);

  // 2. Warm overhead tungsten range spotlight cones
  const lamps = [w * 0.22, w * 0.5, w * 0.78];
  for (const lx of lamps) {
    const cone = ctx.createRadialGradient(lx, ceilH, 10, lx, backWallY * 0.58, Math.max(w, h) * 0.36);
    cone.addColorStop(0, 'rgba(255, 244, 224, 0.14)');
    cone.addColorStop(0.5, 'rgba(255, 238, 210, 0.045)');
    cone.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = cone;
    ctx.fillRect(0, ceilH, w, backWallY - ceilH);
  }

  // Subtle bay stencil markings on the backstop wall (BAY 01 / 02 / 03)
  ctx.save();
  ctx.font = '700 11px "Barlow Condensed", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(245, 245, 242, 0.22)';
  ctx.textAlign = 'center';
  lamps.forEach((lx, idx) => {
    ctx.fillText(`BAY 0${idx + 1}`, lx, beamY - 6);
  });
  ctx.restore();

  // 3. Perspective concrete range floor + lane lines + distance stencils
  const floor = ctx.createLinearGradient(0, backWallY, 0, benchY);
  floor.addColorStop(0, '#1d2027');
  floor.addColorStop(1, '#2c303a');
  ctx.fillStyle = floor;
  ctx.fillRect(0, backWallY, w, benchY - backWallY);

  // Perspective lane dividers + subtle horizontal distance yard lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.075)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (const t of [-0.66, -0.22, 0.22, 0.66]) {
    ctx.moveTo(w * 0.5 + t * w * 0.34, backWallY);
    ctx.lineTo(w * 0.5 + t * w * 0.86, benchY);
  }
  for (const f of [0.32, 0.68]) {
    const ly = backWallY + (benchY - backWallY) * f;
    ctx.moveTo(0, ly);
    ctx.lineTo(w, ly);
  }
  ctx.stroke();

  // Subtle painted distance markers on concrete lane floor
  ctx.save();
  ctx.font = '700 10px "Barlow Condensed", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(245, 245, 242, 0.16)';
  ctx.textAlign = 'left';
  ctx.fillText('25M', w * 0.07, backWallY + (benchY - backWallY) * 0.28);
  ctx.fillText('15M', w * 0.05, backWallY + (benchY - backWallY) * 0.63);
  ctx.restore();

  // Armored firing-line backstop bumper rail with tactical orange trim
  ctx.fillStyle = '#14161b';
  ctx.fillRect(0, backWallY - 5, w, 9);
  ctx.fillStyle = 'rgba(239, 83, 35, 0.68)';
  ctx.fillRect(0, backWallY - 2, w, 2);

  // 4. Angled side ballistic stall partitions (subtle depth framing on far left & right)
  const stallW = Math.min(36, w * 0.045);
  const leftStall = ctx.createLinearGradient(0, 0, stallW, 0);
  leftStall.addColorStop(0, '#121419');
  leftStall.addColorStop(1, '#20232c');
  ctx.fillStyle = leftStall;
  ctx.beginPath();
  ctx.moveTo(0, ceilH);
  ctx.lineTo(stallW * 0.55, ceilH + 18);
  ctx.lineTo(stallW * 0.55, backWallY);
  ctx.lineTo(stallW, benchY);
  ctx.lineTo(0, benchY);
  ctx.closePath();
  ctx.fill();

  const rightStall = ctx.createLinearGradient(w - stallW, 0, w, 0);
  rightStall.addColorStop(0, '#20232c');
  rightStall.addColorStop(1, '#121419');
  ctx.fillStyle = rightStall;
  ctx.beginPath();
  ctx.moveTo(w, ceilH);
  ctx.lineTo(w - stallW * 0.55, ceilH + 18);
  ctx.lineTo(w - stallW * 0.55, backWallY);
  ctx.lineTo(w - stallW, benchY);
  ctx.lineTo(w, benchY);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(stallW * 0.55, ceilH + 18);
  ctx.lineTo(stallW * 0.55, backWallY);
  ctx.lineTo(stallW, benchY);
  ctx.moveTo(w - stallW * 0.55, ceilH + 18);
  ctx.lineTo(w - stallW * 0.55, backWallY);
  ctx.lineTo(w - stallW, benchY);
  ctx.stroke();

  // 5. Overhead steel gantry + recessed range light bars + motorized target-carrier rails + mini security dome
  ctx.fillStyle = '#14161b';
  ctx.fillRect(0, 0, w, ceilH);
  ctx.fillStyle = '#363b47';
  ctx.fillRect(0, ceilH, w, 2.5);

  // Subtle recessed light bars + dark steel trolley rail mounts
  for (const lx of lamps) {
    ctx.fillStyle = '#252932';
    ctx.fillRect(lx - 40, 14, 80, 11);
    ctx.fillStyle = '#f8f1e2';
    ctx.fillRect(lx - 32, 18, 64, 4.5);
    // Target carrier rail stub extending downrange
    ctx.fillStyle = '#2a2f3a';
    ctx.fillRect(lx - 2, ceilH + 2, 4, 14);
  }

  // Tiny overhead security camera dome in upper-right soffit with slow-blinking status LED
  const camX = w - Math.max(30, stallW + 16);
  const camY = ceilH + 3;
  ctx.fillStyle = '#1b1e26';
  ctx.fillRect(camX - 8, camY - 3, 16, 5);
  ctx.fillStyle = '#0e1015';
  ctx.beginPath();
  ctx.arc(camX, camY + 2, 6, 0, Math.PI, false);
  ctx.fill();
  const blink = Math.sin(now * 0.0032) > 0.2;
  ctx.fillStyle = blink ? 'rgba(239, 83, 35, 0.85)' : 'rgba(239, 83, 35, 0.18)';
  ctx.beginPath();
  ctx.arc(camX + 2.5, camY + 4, 1.5, 0, Math.PI * 2);
  ctx.fill();

  // 6. Foreground matte-charcoal shooting stall bench with tactical rubber mat & spent brass detail
  const bench = ctx.createLinearGradient(0, benchY, 0, h);
  bench.addColorStop(0, '#242730');
  bench.addColorStop(1, '#15171d');
  ctx.fillStyle = bench;
  ctx.fillRect(0, benchY, w, h - benchY);

  // Brushed aluminum bench edge rail + subtle hazard tick accent
  ctx.fillStyle = '#4e5565';
  ctx.fillRect(0, benchY, w, 4);
  ctx.fillStyle = '#111318';
  ctx.fillRect(0, benchY + 4, w, 2);

  // Recessed tactical rubber shooting mat centered on the bench
  const matW = Math.min(460, w * 0.56);
  const matX = (w - matW) * 0.5;
  const matY = benchY + 12;
  const matH = Math.max(32, h - benchY - 22);
  ctx.fillStyle = 'rgba(16, 18, 23, 0.72)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(matX, matY, matW, matH, 8);
  ctx.fill();
  ctx.stroke();

  // Subtle brass casings resting near the left corner of the mat (lived-in range detail)
  for (const [dx, dy, rot] of [[18, 16, 0.4], [32, 22, -0.8], [24, 30, 1.15]]) {
    ctx.save();
    ctx.translate(matX + dx, matY + dy);
    ctx.rotate(rot);
    ctx.fillStyle = 'rgba(218, 172, 52, 0.45)';
    ctx.fillRect(-4.5, -1.6, 9, 3.2);
    ctx.fillStyle = 'rgba(150, 106, 20, 0.5)';
    ctx.fillRect(2.5, -1.6, 2, 3.2);
    ctx.restore();
  }
}

/** Clean minimalist camera framing (subtle edge vignette + crisp corner marks). */
export function drawCameraFrame(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.36, w / 2, h / 2, Math.max(w, h) * 0.74);
  vig.addColorStop(0, 'rgba(18, 20, 26, 0.16)');
  vig.addColorStop(1, 'rgba(14, 16, 22, 0.52)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  const m = 14;
  const len = 20;
  ctx.save();
  ctx.strokeStyle = 'rgba(247, 247, 244, 0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(m, m + len); ctx.lineTo(m, m); ctx.lineTo(m + len, m);
  ctx.moveTo(w - m - len, m); ctx.lineTo(w - m, m); ctx.lineTo(w - m, m + len);
  ctx.moveTo(m, h - m - len); ctx.lineTo(m, h - m); ctx.lineTo(m + len, h - m);
  ctx.moveTo(w - m - len, h - m); ctx.lineTo(w - m, h - m); ctx.lineTo(w - m, h - m - len);
  ctx.stroke();
  ctx.restore();
}

/** Crisp dark-graphite ammo tray with metallic brass & copper cartridges. */
export function drawAmmo(ctx: CanvasRenderingContext2D, ammo: number, mag: number, x: number, y: number, compact = false): void {
  const padX = compact ? 9 : 12;
  const padY = compact ? 7 : 9;
  const spacing = compact ? 12 : 15;
  const bw = compact ? 6.5 : 8;
  const trayW = padX * 2 + mag * spacing + (ammo === 0 ? (compact ? 58 : 74) : (compact ? 34 : 42));
  const trayH = compact ? 36 : 44;

  drawComicCard(ctx, x - padX, y - padY, trayW, trayH, ammo === 0 ? 'rgba(68, 20, 18, 0.92)' : 'rgba(20, 22, 27, 0.86)', 10);

  ctx.save();
  for (let i = 0; i < mag; i++) {
    const bx = x + i * spacing;
    const loaded = i < ammo;
    const bodyY = compact ? y + 6 : y + 8;
    const bodyH = compact ? 14 : 17;
    if (loaded) {
      ctx.fillStyle = '#e6b83a';
      ctx.fillRect(bx, bodyY, bw, bodyH);
      ctx.fillStyle = '#d46a34';
      ctx.beginPath();
      ctx.moveTo(bx, bodyY);
      ctx.quadraticCurveTo(bx + bw * 0.5, bodyY - (compact ? 7 : 9), bx + bw, bodyY);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.fillRect(bx + 1.2, bodyY + 1, 1.5, bodyH - 2);
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(bx + 1, bodyY, bw - 2, bodyH);
    }
  }

  ctx.fillStyle = ammo === 0 ? '#ff6b57' : '#f5f5f2';
  ctx.font = `800 ${compact ? 15 : 18}px "Barlow Condensed", system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText(ammo === 0 ? 'RELOAD' : `${ammo}/${mag}`, x + mag * spacing + 6, y + (compact ? 15 : 19));
  ctx.restore();
}
