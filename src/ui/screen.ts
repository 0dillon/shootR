// Screen interface, app context and helpers shared by all screens.

import type { Config, ConfigStore } from '../config';
import type { AimMapper } from '../aim/calibration';
import type { AmmoSystem } from '../game/ammo';
import { MAG_SIZE, pickupGrabSlack } from '../game/ammo';
import type { GesturePipeline, HandState, PipelineOutput } from '../gestures/pipeline';
import type { Tracker } from '../tracking/landmarker';
import { HAND_CONNECTIONS } from '../tracking/types';
import { videoUVToScreen } from '../game/hitzones';
import type { Sfx } from './audio';
import type { Character3DStage } from './character3d';
import type { Weapon3DView } from './weapon3d';
import { COLORS, drawCrosshair, drawPinchCursor, sidearmAnchors, type Fx } from './fx';
import type { InputEvent, InputHub } from './input';

export type ScreenName = 'start' | 'tutorial' | 'aimcal' | 'firecal' | 'menu' | 'practice' | 'precision' | 'tommy' | 'duel';

export interface AppCtx {
  cfg: Config;
  store: ConfigStore;
  input: InputHub;
  ammo: AmmoSystem;
  fx: Fx;
  sfx: Sfx;
  stage3d: Character3DStage;
  weapon3d: Weapon3DView;
  mapper: AimMapper;
  pipeline: GesturePipeline;
  tracker: Tracker | null;
  camVideo: HTMLVideoElement;
  stream: MediaStream | null;
  /** DOM container for the active screen's panels. */
  ui: HTMLElement;
  w: number;
  h: number;
  replaying: boolean;
  go(name: ScreenName, arg?: unknown): void;
  /** Advance the first-launch flow (or return to the menu). */
  done(): void;
}

export interface Screen {
  /** Show the mirrored camera feed behind the canvas. */
  readonly showCamera: boolean;
  /** Pinch-to-reload pickups are active (checked on every tracking frame). */
  readonly usesAmmo?: boolean;
  enter(arg?: unknown): void;
  exit(): void;
  update(dt: number, now: number, events: InputEvent[]): void;
  render(ctx: CanvasRenderingContext2D, now: number, dt: number): void;
  /** Called for every processed tracking frame (exact per-frame sampling). */
  onFrame?(out: PipelineOutput): void;
  status?(): string | null;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export function gunHand(hands: HandState[]): HandState | null {
  let best: HandState | null = null;
  for (const h of hands) if (h.gun && (!best || h.gunSince > best.gunSince)) best = h;
  return best;
}

export function trackerStatus(app: AppCtx, ammo: AmmoSystem | null): string {
  if (app.replaying) return `Replay · ${handStatus(app, ammo)}`;
  if (!app.tracker) return 'Tap to shoot · Tap ammo to reload';
  if (app.input.mouseMode) return 'Touch / Mouse (M for hand)';
  if (!app.input.handsFresh) return 'Waiting for camera…';
  return handStatus(app, ammo);
}

function handStatus(app: AppCtx, ammo: AmmoSystem | null): string {
  const hands = app.input.hands;
  if (hands.length === 0) return 'Show your hand to aim';
  const empty = ammo !== null && !ammo.infinite && ammo.ammo === 0;
  if (hands.some((h) => h.pinch)) return 'Pinch on ammo to reload';
  if (empty) return 'Empty — pinch ammo!';
  const mag = ammo && !ammo.infinite ? ` ${ammo.ammo}/${MAG_SIZE}` : '';
  return `Ready${mag} · Flick up to shoot`;
}

/** Draw crosshairs for each aiming hand and pinch cursors for pinching hands. */
export function drawPointers(ctx: CanvasRenderingContext2D, app: AppCtx, ammo: AmmoSystem | null): void {
  const empty = ammo !== null && !ammo.infinite && ammo.ammo === 0;
  const now = performance.now();
  const shotAge = now - app.fx.lastShotAt;
  const bloom = shotAge >= 0 && shotAge < 150 ? 1 - shotAge / 150 : 0;
  const slack = pickupGrabSlack(app.w, app.h);
  for (const p of app.input.pinches()) {
    let prog = 0;
    if (ammo) for (const v of ammo.grabProgress.values()) prog = Math.max(prog, v);
    if (p.active) drawPinchCursor(ctx, p.x, p.y, true, prog);
  }
  for (const a of app.input.aims()) {
    const overPickup = !!ammo && ammo.pickups.some((p) => Math.hypot(a.x - p.x, a.y - p.y) < p.r + slack);
    const col = empty ? COLORS.empty : overPickup ? COLORS.pinch : COLORS.ready;
    drawCrosshair(ctx, a.x, a.y, col, app.w < 520 ? 19 : 23, bloom);
  }
}

/**
 * Standard shooting handler for hand + mouse. Clicks on pickups reload;
 * other clicks fire (mouse fallback). Returns shot positions.
 */
export function handleShooting(app: AppCtx, events: InputEvent[], ammo: AmmoSystem, now: number, onShot: (x: number, y: number) => void, enabled = true): void {
  for (const e of events) {
    if (e.type === 'click') {
      if (ammo.clickAt(e.x, e.y)) continue;
      if (enabled) fire(e.x, e.y);
    } else if (e.type === 'fire' && !app.input.mouseMode && enabled) fire(e.x, e.y);
  }
  function fire(x: number, y: number) {
    if (!ammo.tryFire()) {
      app.sfx.empty();
      app.fx.text(x, y - 30, now, 'EMPTY!', COLORS.empty);
      return;
    }
    app.sfx.shot();
    app.weapon3d.triggerShot(now, 1);
    const a3d = app.weapon3d.getAnchors(app.w, app.h);
    const { muzzleX, muzzleY } = a3d ?? sidearmAnchors(app.w, app.h, x, y);
    app.fx.shot(x, y, now, muzzleX, muzzleY);
    onShot(x, y);
  }
}

/** Draw hand skeletons over the full-screen mirrored camera view. */
export function drawSkeletons(ctx: CanvasRenderingContext2D, app: AppCtx): void {
  const vw = app.camVideo.videoWidth || 1280;
  const vh = app.camVideo.videoHeight || 720;
  const rect = { x: 0, y: 0, w: app.w, h: app.h };
  for (const h of app.input.hands) {
    const im = h.image;
    const pt = (j: number) => videoUVToScreen(im[j * 3], im[j * 3 + 1], rect, vw, vh, app.cfg.mirrorCamera);
    ctx.strokeStyle = h.gun ? COLORS.green : h.pinch ? COLORS.pinch : 'rgba(255,253,244,0.8)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const p = pt(a);
      const q = pt(b);
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();
  }
}

export function fmt(n: number, d = 0): string {
  return Number.isFinite(n) ? n.toFixed(d) : '—';
}
