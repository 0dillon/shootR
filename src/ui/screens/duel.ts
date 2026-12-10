// 1v1 online duel: lobby (host/join with room code), opponent's webcam full
// screen, own camera as mirrored picture-in-picture with the opponent's laser
// dot, victim-authoritative hits, HP, best-of-5 rounds.

import { MAG_SIZE } from '../../game/ammo';
import { DuelController, MAX_HP, type DuelPhase } from '../../game/duel';
import { FACE_MISSING_BODY_MS, screenToVideoUV, videoUVToScreen, zonesFromFace, type Rect } from '../../game/hitzones';
import { PeerTransport } from '../../net/peerTransport';
import { isValidRoomCode, normalizeRoomCode, type ConnStatus } from '../../net/types';
import { button } from '../settingsPanel';
import { COLORS, drawAmmo, drawComicCard, drawPickup } from '../fx';
import type { InputEvent } from '../input';
import { drawPointers, el, handleShooting, trackerStatus, type AppCtx, type Screen } from '../screen';

const STATUS_TEXT: Record<ConnStatus, string> = {
  idle: 'Offline',
  starting: 'Contacting signaling server…',
  waiting: 'Waiting for opponent…',
  connecting: 'Connecting…',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
  disconnected: 'Disconnected',
  error: 'Connection error',
};

export class DuelScreen implements Screen {
  readonly showCamera = false;
  readonly usesAmmo = true;
  private root: HTMLElement | null = null;
  private net: PeerTransport | null = null;
  private duel: DuelController | null = null;
  private conn: ConnStatus = 'idle';
  private statusDetail = '';
  private shots = new Map<number, { x: number; y: number }>();
  private inMatch = false;
  private faceMissingSent = false;
  private banner = '';
  private bannerUntil = 0;
  private remote: HTMLVideoElement;
  private pip: HTMLVideoElement;
  private hasRemoteVideo = false;
  private lastCount = -1;
  /** Duel logic ticks on a timer too, so hits resolve even when rendering is throttled. */
  private tickTimer = 0;

  constructor(private app: AppCtx) {
    this.remote = document.getElementById('remote') as HTMLVideoElement;
    this.pip = document.getElementById('pip') as HTMLVideoElement;
  }

  enter(arg?: unknown): void {
    this.inMatch = false;
    this.shots.clear();
    this.app.ammo.reset();
    this.app.ammo.infinite = false;
    void this.app.tracker?.enableFace(true);
    this.lobby(typeof arg === 'string' ? arg : '');
  }

  exit(): void {
    clearInterval(this.tickTimer);
    this.net?.close();
    this.net = null;
    this.duel = null;
    this.root?.remove();
    this.remote.srcObject = null;
    this.remote.hidden = true;
    this.pip.srcObject = null;
    this.pip.hidden = true;
    document.body.classList.remove('in-duel');
    void this.app.tracker?.enableFace(false);
    this.app.fx.clear();
  }

  private setRoot(node: HTMLElement): void {
    this.root?.remove();
    this.root = node;
    this.app.ui.appendChild(node);
  }

  private lobby(prefill: string): void {
    const p = el('div', 'panel center');
    p.innerHTML = `<h2>1v1 Duel</h2>
      <p>Best of 5 · 100 HP · Live webcam face-off.</p>`;
    const host = button('Host room', () => this.start('host', null), 'primary');
    const input = el('input', 'code-input');
    input.placeholder = 'CODE';
    input.maxLength = 5;
    input.value = prefill;
    input.autocapitalize = 'characters';
    input.addEventListener('input', () => (input.value = normalizeRoomCode(input.value)));
    const join = button('Join', () => {
      const code = normalizeRoomCode(input.value);
      if (!isValidRoomCode(code)) {
        msg.textContent = 'Enter a 5-letter room code.';
        msg.className = 'err';
        return;
      }
      this.start('guest', code);
    }, 'sunny');
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') join.click();
    });
    const row = el('div', 'row');
    row.append(input, join);
    const msg = el('p', 'dim small');
    msg.textContent = this.app.tracker ? '' : 'Mouse mode: opponent sees no camera.';
    p.append(host, el('p', 'dim', 'or join with a code'), row, msg, button('Back', () => this.app.go('menu')));
    this.setRoot(p);
    if (prefill && isValidRoomCode(prefill)) join.click();
  }

  private start(role: 'host' | 'guest', code: string | null): void {
    const cfg = this.app.cfg;
    const net = new PeerTransport(role, code, { turnUrl: cfg.turnUrl, turnUser: cfg.turnUser, turnCred: cfg.turnCred });
    this.net = net;
    const duel = new DuelController(role, net, {
      now: () => performance.now(),
      face: () => {
        const t = this.app.tracker;
        if (!t) return { box: null, missingMs: Infinity };
        return { box: t.face, missingMs: t.faceSeenAt ? performance.now() - t.faceSeenAt : Infinity };
      },
      onShotResult: (id, zone, dmg) => {
        const s = this.shots.get(id);
        this.shots.delete(id);
        if (!s) return;
        const now = performance.now();
        this.app.fx.hit(s.x, s.y, now, zone, zone === 'miss' ? 'miss' : `${zone === 'head' ? 'HEADSHOT ' : ''}-${dmg}`);
        if (zone === 'head') this.app.sfx.headshot();
        else if (zone === 'body') this.app.sfx.hit();
      },
      onDamaged: () => {
        this.app.fx.hurt();
        this.app.sfx.hurt();
      },
      onPhase: (ph) => this.onPhase(ph),
      onRound: (winner) => this.flash(winner === role ? 'Round won!' : 'Round lost', 2200),
      onMatch: (winner) => this.matchOver(winner === role),
    });
    this.duel = duel;
    clearInterval(this.tickTimer);
    this.tickTimer = window.setInterval(() => duel.tick(), 20);
    net.onStatus((s, d) => {
      this.conn = s;
      this.statusDetail = d ?? '';
      duel.setConnected(s === 'connected');
      if (s === 'connected' && !this.inMatch) this.enterMatch();
      if (!this.inMatch) this.waitingPanel();
    });
    net.onRemoteStream((s) => {
      this.remote.srcObject = s;
      this.remote.hidden = false;
      void this.remote.play().catch(() => {});
      this.hasRemoteVideo = s.getVideoTracks().length > 0;
    });
    this.waitingPanel();
    net.start(this.app.stream).catch((e: unknown) => {
      this.conn = 'error';
      this.statusDetail = e instanceof Error ? e.message : String(e);
      this.waitingPanel();
    });
  }

  private waitingPanel(): void {
    const net = this.net;
    if (!net) return;
    const p = el('div', 'panel center');
    const isErr = this.conn === 'error' || this.conn === 'disconnected';
    if (net.role === 'host') {
      const link = `${location.origin}${location.pathname}?room=${net.roomCode}`;
      p.innerHTML = `<h2>Room code</h2><div class="room-code">${this.conn === 'starting' ? '·····' : net.roomCode}</div>
        <p>${STATUS_TEXT[this.conn]}</p><p class="dim small">Share the code, or the link: <code>${escapeHtml(link)}</code></p>`;
      p.appendChild(button('Copy invite link', () => void navigator.clipboard?.writeText(link)));
    } else {
      p.innerHTML = `<h2>Joining ${net.roomCode}</h2><p>${STATUS_TEXT[this.conn]}</p>`;
    }
    if (this.statusDetail) p.appendChild(el('p', isErr ? 'err' : 'dim', escapeHtml(this.statusDetail)));
    p.appendChild(button(isErr ? 'Back' : 'Cancel', () => {
      this.net?.close();
      this.net = null;
      this.lobby('');
    }));
    this.setRoot(p);
  }

  private enterMatch(): void {
    this.inMatch = true;
    document.body.classList.add('in-duel');
    this.pip.srcObject = this.app.stream;
    this.pip.hidden = !this.app.stream;
    if (this.app.stream) void this.pip.play().catch(() => {});
    const bar = el('div', 'corner');
    bar.appendChild(button('Leave', () => this.app.go('menu')));
    this.setRoot(bar);
    this.duel?.ready();
  }

  private onPhase(ph: DuelPhase): void {
    if (ph === 'fighting') {
      this.app.ammo.reset();
      this.flash('FIGHT!', 800);
      this.app.sfx.beep(true);
    }
    if (ph === 'paused') this.flash('Opponent disconnected — waiting…', 60_000);
  }

  private flash(text: string, ms: number): void {
    this.banner = text;
    this.bannerUntil = performance.now() + ms;
  }

  private matchOver(won: boolean): void {
    const p = el('div', 'panel center');
    const s = this.duel!.scores;
    p.innerHTML = `<h2>${won ? 'You win the match!' : 'You lose the match'}</h2><p class="big">${s.host} – ${s.guest}</p>`;
    p.append(
      button('Rematch', () => {
        this.duel?.rematch();
        p.remove();
      }, 'primary'),
      button('Leave', () => this.app.go('menu')),
    );
    this.app.ui.appendChild(p);
  }

  private remoteRect(): Rect {
    return { x: 0, y: 0, w: this.app.w, h: this.app.h };
  }

  private pipRect(): Rect {
    const r = this.pip.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }

  /** Screen point -> opponent video coords; falls back to screen-normalized if no video. */
  private toOpp(x: number, y: number): { u: number; v: number } | null {
    const vw = this.remote.videoWidth;
    const vh = this.remote.videoHeight;
    if (this.hasRemoteVideo && vw > 0) return screenToVideoUV(x, y, this.remoteRect(), vw, vh, false);
    return { u: x / this.app.w, v: y / this.app.h };
  }

  update(dt: number, now: number, events: InputEvent[]): void {
    const duel = this.duel;
    if (!duel || !this.inMatch) return;
    duel.tick();
    const { ammo } = this.app;
    const fighting = duel.phase === 'fighting';
    ammo.update(dt, now, this.app.w, this.app.h);
    handleShooting(this.app, events, ammo, now, (x, y) => {
      const uv = this.toOpp(x, y);
      if (!uv) {
        this.app.fx.hit(x, y, now, 'miss');
        return;
      }
      const id = duel.fire(uv.u, uv.v);
      if (id > 0) this.shots.set(id, { x, y });
    }, fighting);

    // Aim broadcast (~15 Hz, rate-limited inside).
    const a = this.app.input.aims()[0];
    duel.sendAim(a ? this.toOpp(a.x, a.y) : null);

    // Face visibility warning (anti-hiding).
    const t = this.app.tracker;
    const missing = !!t && (!t.faceSeenAt || now - t.faceSeenAt > 1000);
    if (missing !== this.faceMissingSent) {
      this.faceMissingSent = missing;
      duel.sendFaceStatus(missing);
    }
    if (duel.phase === 'countdown') {
      const n = Math.ceil((duel.countdownEnd - now) / 1000);
      if (n !== this.lastCount && n > 0) this.app.sfx.beep(false);
      this.lastCount = n;
    }
  }

  render(ctx: CanvasRenderingContext2D, now: number): void {
    const { w, h, ammo } = this.app;
    const duel = this.duel;
    if (!duel || !this.inMatch) return;

    // PIP overlays: own hit zones + opponent's laser dot (PIP is mirrored).
    if (!this.pip.hidden) {
      const pr = this.pipRect();
      const vw = this.app.camVideo.videoWidth || 1280;
      const vh = this.app.camVideo.videoHeight || 720;
      ctx.save();
      ctx.beginPath();
      ctx.rect(pr.x, pr.y, pr.w, pr.h);
      ctx.clip();
      const f = this.app.tracker?.face;
      if (f && this.app.tracker && now - this.app.tracker.faceSeenAt < FACE_MISSING_BODY_MS) {
        const z = zonesFromFace(f);
        for (const [r, c] of [[z.head, 'rgba(255,90,90,0.7)'], [z.body, 'rgba(255,255,255,0.4)']] as const) {
          const a = videoUVToScreen(r.x, r.y, pr, vw, vh, true);
          const b = videoUVToScreen(r.x + r.w, r.y + r.h, pr, vw, vh, true);
          ctx.strokeStyle = c;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(Math.min(a.x, b.x), a.y, Math.abs(b.x - a.x), b.y - a.y);
        }
      }
      if (duel.oppAim) {
        const p = videoUVToScreen(duel.oppAim.u, duel.oppAim.v, pr, vw, vh, true);
        ctx.fillStyle = COLORS.red;
        ctx.strokeStyle = COLORS.ink;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    for (const p of ammo.pickups) drawPickup(ctx, p, now, ammo.grabProgress.get(p.id) ?? 0);

    // Clean range HP bars + score.
    const me = duel.role;
    const bar = (x: number, hp: number, label: string, align: 'left' | 'right') => {
      const bw = Math.min(320, w * 0.28);
      const bx = align === 'left' ? x : x - bw;
      drawComicCard(ctx, bx, 16, bw, 20, 'rgba(20, 22, 27, 0.86)', 7);
      ctx.fillStyle = hp > 50 ? COLORS.green : hp > 25 ? COLORS.pinch : COLORS.empty;
      const fw = ((bw - 6) * Math.max(0, hp)) / MAX_HP;
      if (fw > 0) {
        ctx.beginPath();
        ctx.roundRect(align === 'left' ? bx + 3 : bx + bw - 3 - fw, 19, fw, 14, 5);
        ctx.fill();
      }
      const lbl = `${label} ${Math.max(0, hp)}`;
      ctx.font = '800 14px "Barlow Condensed", system-ui, sans-serif';
      const tw = ctx.measureText(lbl).width + 16;
      const tx = align === 'left' ? bx : bx + bw - tw;
      drawComicCard(ctx, tx, 42, tw, 22, 'rgba(20, 22, 27, 0.86)', 6);
      ctx.fillStyle = COLORS.text;
      ctx.textAlign = 'center';
      ctx.fillText(lbl, tx + tw / 2, 58);
    };
    bar(18, duel.hp, 'YOU', 'left');
    bar(w - 18, duel.oppHp, 'FOE', 'right');
    const my = duel.scores[me];
    const their = duel.scores[duel.opponent];
    drawComicCard(ctx, w / 2 - 52, 14, 104, 40, 'rgba(20, 22, 27, 0.88)', 10);
    ctx.textAlign = 'center';
    ctx.fillStyle = COLORS.text;
    ctx.font = '800 26px "Barlow Condensed", system-ui, sans-serif';
    ctx.fillText(`${my} – ${their}`, w / 2, 42);

    if (duel.phase === 'countdown') {
      const n = Math.max(1, Math.ceil((duel.countdownEnd - now) / 1000));
      ctx.font = '400 120px "Lilita One", "Fredoka", system-ui, sans-serif';
      ctx.lineWidth = 10;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = COLORS.ink;
      ctx.strokeText(String(n), w / 2, h / 2 + 40);
      ctx.fillStyle = COLORS.pinch;
      ctx.fillText(String(n), w / 2, h / 2 + 40);
    }
    if (now < this.bannerUntil && this.banner) {
      ctx.font = '400 52px "Lilita One", "Fredoka", system-ui, sans-serif';
      ctx.lineWidth = 8;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = COLORS.ink;
      ctx.strokeText(this.banner, w / 2, h * 0.3);
      ctx.fillStyle = COLORS.pinch;
      ctx.fillText(this.banner, w / 2, h * 0.3);
    }
    if (this.faceMissingSent) {
      ctx.fillStyle = 'rgba(255,90,90,0.9)';
      ctx.font = 'bold 18px system-ui, sans-serif';
      ctx.fillText('Your face is not visible — incoming shots count as body hits', w / 2, h - 110);
    }
    if (duel.oppFaceMissing) {
      ctx.fillStyle = COLORS.pinch;
      ctx.font = '14px system-ui, sans-serif';
      ctx.fillText('Opponent is hiding: every shot counts as a body hit', w / 2, 78);
    }
    drawAmmo(ctx, ammo.ammo, MAG_SIZE, 20, h - 104);
    drawPointers(ctx, this.app, ammo);
  }

  status(): string | null {
    if (!this.inMatch) return null;
    const d = this.duel;
    if (d && d.phase !== 'fighting' && d.phase !== 'countdown') return `Duel: ${d.phase === 'paused' ? 'paused (waiting for opponent)' : d.phase === 'roundOver' ? 'round over' : d.phase}`;
    return trackerStatus(this.app, this.app.ammo);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
