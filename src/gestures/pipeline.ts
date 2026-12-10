// Gesture pipeline: FrameInput (landmarks) -> per-hand state + discrete events.
//
// Finger pose is deliberately ignored: any visible hand aims and an upward
// hand flick fires. Per hand: knuckle position in the image -> calibration
// mapping -> One Euro filter; flick detection on the 2D hand lift (plus an
// index-finger lift, opt-in); pinch detection for
// reloading (the pinch grabs at the hand's crosshair, and a pinching hand
// cannot fire). Hand identity is kept across frames by HandTracker; per-hand
// buffers reset if a hand is missing for longer than lostResetMs.

import type { Config } from '../config';
import { computeAimFeatures, computeElevation, computeFingerLift, computeLift, computeThumbHammer } from '../aim/features';
import type { AimMapper } from '../aim/calibration';
import { NUM_FEATURES } from '../aim/calibration';
import { HandTracker, MAX_HANDS } from '../tracking/handTracker';
import { OneEuro2D, type EuroParams } from '../tracking/oneEuro';
import { LM, type FrameInput, type HandFrame, type Handedness } from '../tracking/types';
import { FlickDetector } from './flick';
import { dist } from './geometry';
import { PinchDetector } from './pinch';

/** No shots for this long after a hand appears (MediaPipe's first frames jump around). */
const SETTLE_MS = 250;
/** No shots for this long after a pinch ends (releasing moves the hand). */
const AFTER_PINCH_MS = 300;
/** Keep the last crosshair/pinch state alive across brief MediaPipe dropout frames. */
const HAND_HOLD_MS = 220;

export interface Point {
  x: number;
  y: number;
}

/** Which detector fired: 2D hand tip-up, thumb trigger drop, or index finger (opt-in). */
export type FireSource = 'hand' | 'finger' | 'thumb';

export type GestureEvent =
  | { type: 'fire'; handId: number; x: number; y: number; t: number; source: FireSource }
  | { type: 'pinchStart' | 'pinchHold' | 'pinchEnd'; handId: number; x: number; y: number; t: number };

export interface HandState {
  id: number;
  slot: number;
  handed: Handedness;
  /** Seen in the current frame. */
  present: boolean;
  lastSeen: number;
  /** Hand can aim and fire: visible and not pinching. */
  gun: boolean;
  /** ms since the hand appeared (0 while pinching). */
  gunSince: number;
  pinchDist: number;
  /** |index tip - wrist| / |index MCP - wrist|: low in a fist. */
  indexReach: number;
  pinch: boolean;
  pinchHeldMs: number;
  yaw: number;
  pitch: number;
  /** 2D hand lift in degree-equivalents (main flick signal). */
  elev: number;
  /** 3D palm elevation, continuous through vertical (debug display only). */
  worldElev: number;
  pitchVel: number;
  features: Float64Array;
  /** Normalized screen coords (0..1). */
  aimRaw: Point;
  aim: Point;
  /** Where a pinch grabs: the hand's crosshair. */
  pinchCursor: Point;
  /** Latest landmarks (references into pipeline-owned buffers). */
  world: Float32Array;
  image: Float32Array;
}

export interface PipelineOutput {
  t: number;
  hands: HandState[];
  events: GestureEvent[];
}

class HandProcessor {
  readonly state: HandState;
  readonly flick = new FlickDetector();
  private fingerFlick = new FlickDetector();
  private thumbFlick = new FlickDetector();
  private pinch = new PinchDetector();
  private aimFilter = new OneEuro2D();
  private lastT = -Infinity;
  private lastShotT = -Infinity;
  private firstSeenT = 0;
  private indexCurledAt = -Infinity;
  private thumbBlockedAt = -Infinity;
  private lastPinchT = -Infinity;
  private tipOffX = 0;
  private tipOffY = 0;
  private hasTipOff = false;
  private mobileCfg: Config | null = null;

  constructor(slot: number) {
    this.state = {
      id: -1, slot, handed: 'Right', present: false, lastSeen: -Infinity,
      gun: false, gunSince: 0, pinchDist: 1, indexReach: 2, pinch: false, pinchHeldMs: 0,
      yaw: 0, pitch: 0, elev: 0, worldElev: 0, pitchVel: 0, features: new Float64Array(NUM_FEATURES),
      aimRaw: { x: 0.5, y: 0.5 }, aim: { x: 0.5, y: 0.5 }, pinchCursor: { x: 0.5, y: 0.5 },
      world: new Float32Array(63), image: new Float32Array(63),
    };
  }

  reset(): void {
    this.flick.reset();
    this.fingerFlick.reset();
    this.thumbFlick.reset();
    this.pinch.reset();
    this.aimFilter.reset();
    this.lastShotT = -Infinity;
    this.indexCurledAt = -Infinity;
    this.thumbBlockedAt = -Infinity;
    this.lastPinchT = -Infinity;
    this.tipOffX = 0;
    this.tipOffY = 0;
    this.hasTipOff = false;
    this.firstSeenT = this.lastT;
    const s = this.state;
    s.gun = s.pinch = false;
    s.pinchHeldMs = 0;
    s.lastSeen = -Infinity;
  }

  update(h: HandFrame, t: number, aspect: number | undefined, cfg: Config, mapper: AimMapper, euro: EuroParams, events: GestureEvent[]): void {
    const s = this.state;
    // Tracking lost too long, or the time base jumped backwards (live <-> replay): reset buffers.
    if (t - this.lastT > cfg.lostResetMs || t < this.lastT) {
      this.lastT = t;
      this.reset();
    }
    this.lastT = t;
    s.present = true;
    s.lastSeen = t;
    s.handed = h.handed;
    s.world.set(h.world);
    s.image.set(h.image);
    const w = s.world;

    // Pinch metrics first: use 3D world distance ÷ palm width (never 2D image
    // distance, because pointing a finger-gun at the camera overlaps thumb and
    // index in 2D and would false-pinch and block shooting).
    const size = Math.max(1e-4, dist(w, LM.INDEX_MCP, LM.PINKY_MCP));
    s.pinchDist = dist(w, LM.THUMB_TIP, LM.INDEX_TIP) / size;
    s.indexReach = dist(w, LM.WRIST, LM.INDEX_TIP) / Math.max(1e-4, dist(w, LM.WRIST, LM.INDEX_MCP));
    const indexExtended = s.indexReach > 1.5;

    // Portrait mobile camera adaptation (aspect < 1): phones held lower in portrait mode
    // foreshorten vertical lift, run at lower FPS (smearing peak velocity), and place
    // thumb closer to index in close-up frames. Desktop (aspect >= 1) stays 100% unchanged.
    let effCfg = cfg;
    if (aspect !== undefined && aspect < 1) {
      if (!this.mobileCfg) this.mobileCfg = { ...cfg };
      else Object.assign(this.mobileCfg, cfg);
      this.mobileCfg.flickVelDegS = Math.round(cfg.flickVelDegS * 0.72);
      this.mobileCfg.flickMinAngleDeg = Math.max(8, Math.round(cfg.flickMinAngleDeg * 0.72));
      this.mobileCfg.fingerFlick = true;
      this.mobileCfg.pinchEnter = cfg.pinchEnter * 0.84;
      this.mobileCfg.pinchExit = cfg.pinchExit * 0.88;
      effCfg = this.mobileCfg;
    }

    // Aim: follow the index fingertip directly when not pinching, anchored to the palm
    // knuckle centre during a pinch so the crosshair stays glued to the pickup.
    computeAimFeatures(w, s.image, s.features, effCfg.mirrorCamera);
    s.yaw = s.features[0];
    s.pitch = s.features[1];
    const tipX = effCfg.mirrorCamera ? 1 - s.image[LM.INDEX_TIP * 3] : s.image[LM.INDEX_TIP * 3];
    const tipY = s.image[LM.INDEX_TIP * 3 + 1];
    const pinchingNow = this.pinch.active || (s.pinchDist < effCfg.pinchEnter && s.indexReach > effCfg.pinchMinReach);
    if (s.indexReach > 1.25 && !pinchingNow) {
      this.tipOffX = tipX - s.features[2];
      this.tipOffY = tipY - s.features[3];
      this.hasTipOff = true;
    }
    if (this.hasTipOff) {
      s.features[2] += this.tipOffX;
      s.features[3] += this.tipOffY;
    }
    s.elev = computeLift(s.image, aspect);
    s.worldElev = computeElevation(w);
    mapper.map(s.features, s.aimRaw);
    this.aimFilter.filter(s.aimRaw.x, s.aimRaw.y, t, euro, 0.08);
    s.aim.x = Math.min(0.985, Math.max(0.015, this.aimFilter.x));
    s.aim.y = Math.min(0.985, Math.max(0.015, this.aimFilter.y));
    s.pinchCursor.x = s.aim.x;
    s.pinchCursor.y = s.aim.y;

    // Pinch (reload): require indexReach > pinchMinReach to enter, with hysteresis
    // once active so pressing thumb + index tightly together never cancels a pinch.
    const p = this.pinch;
    const pinchAllowed = p.active ? s.indexReach > effCfg.pinchMinReach - 0.12 : s.indexReach > effCfg.pinchMinReach;
    p.update(t, s.pinchDist, pinchAllowed, effCfg);
    s.pinch = p.active;
    s.pinchHeldMs = p.heldMs;
    const cx = s.pinchCursor.x;
    const cy = s.pinchCursor.y;
    if (p.justStarted) events.push({ type: 'pinchStart', handId: s.id, x: cx, y: cy, t });
    if (p.justHeld) events.push({ type: 'pinchHold', handId: s.id, x: cx, y: cy, t });
    if (p.justEnded) events.push({ type: 'pinchEnd', handId: s.id, x: cx, y: cy, t });

    // Only block firing after a confirmed pinch (after pinchEnterFrames), so a
    // single noisy frame never silently locks out shooting.
    if (s.pinch) this.lastPinchT = t;
    s.gun = !s.pinch;
    s.gunSince = s.gun ? t - this.firstSeenT : 0;

    // Fire: upward hand flick (2D), finger-gun thumb trigger drop, or (opt-in / mobile) extended index flick (2D).
    if (!indexExtended) {
      // Forget curled-finger history: uncurling the index must not look like a recoil.
      this.indexCurledAt = t;
      this.fingerFlick.reset();
    }
    const thumbEligible = effCfg.thumbTrigger && s.gun && indexExtended && s.pinchDist > effCfg.pinchExit;
    if (!thumbEligible) {
      this.thumbBlockedAt = t;
      this.thumbFlick.reset();
    }
    const fingerReady = effCfg.fingerFlick && s.gun && indexExtended && t - this.indexCurledAt > 200;
    const thumbReady = thumbEligible && t - this.thumbBlockedAt > 180;
    const canFire = s.gun && t - this.lastShotT >= effCfg.minShotIntervalMs && t - this.lastPinchT > AFTER_PINCH_MS && t - this.firstSeenT > SETTLE_MS;
    const palmFr = this.flick.update(t, s.elev, s.aim.x, s.aim.y, canFire, true, effCfg);
    // Only fed while the index is extended, so curled-finger samples never enter its history.
    const fingerFr = effCfg.fingerFlick && indexExtended
      ? this.fingerFlick.update(t, computeFingerLift(s.image, aspect), s.aim.x, s.aim.y, canFire && fingerReady, true, effCfg)
      : null;
    const thumbFr = thumbEligible
      ? this.thumbFlick.update(t, computeThumbHammer(s.image, aspect), s.aim.x, s.aim.y, canFire && thumbReady, true, effCfg)
      : null;
    s.pitchVel = Math.max(this.flick.lastVel, fingerReady ? this.fingerFlick.lastVel : -Infinity);
    const fr = palmFr ?? thumbFr ?? fingerFr;
    const source: FireSource = palmFr ? 'hand' : thumbFr ? 'thumb' : 'finger';
    if (fr) {
      this.lastShotT = t;
      for (const d of [this.flick, this.fingerFlick, this.thumbFlick]) if (d.state === 'armed') d.suppress(t);
      events.push({ type: 'fire', handId: s.id, x: fr.x, y: fr.y, t, source });
    }
  }

  markAbsent(): void {
    this.state.present = false;
  }
}

export class GesturePipeline {
  private tracker = new HandTracker();
  private procs = Array.from({ length: MAX_HANDS }, (_, i) => new HandProcessor(i));
  private readonly out: PipelineOutput = { t: 0, hands: [], events: [] };
  private readonly euro: EuroParams = { minCutoff: 1, beta: 0, dCutoff: 1 };
  /** Called with every processed frame (for recorder / debug). */
  frameCount = 0;

  constructor(readonly cfg: Config, readonly mapper: AimMapper) {}

  reset(): void {
    this.tracker.reset();
    for (const p of this.procs) {
      p.reset();
      p.markAbsent();
    }
  }

  /** Access to per-slot flick detectors (debug graphs). */
  flickDetector(slot: number): FlickDetector {
    return this.procs[slot].flick;
  }

  process(frame: FrameInput): PipelineOutput {
    const cfg = this.cfg;
    const out = this.out;
    out.t = frame.t;
    out.events.length = 0;
    out.hands.length = 0;
    this.euro.minCutoff = cfg.euroMinCutoff;
    this.euro.beta = cfg.euroBeta;
    this.euro.dCutoff = cfg.euroDCutoff;
    this.frameCount++;

    const reinit = this.tracker.assign(frame.hands, frame.t, cfg.lostResetMs, cfg.trackMatchDist);
    for (const p of this.procs) p.markAbsent();
    for (let s = 0; s < MAX_HANDS; s++) {
      const tr = this.tracker.tracks[s];
      if (reinit & (1 << s)) this.procs[s].reset();
      this.procs[s].state.id = tr.active ? tr.id : -1;
    }
    const n = Math.min(frame.hands.length, MAX_HANDS);
    for (let i = 0; i < n; i++) {
      const s = this.tracker.assignment[i];
      if (s < 0) continue;
      this.procs[s].update(frame.hands[i], frame.t, frame.aspect, cfg, this.mapper, this.euro, out.events);
    }
    for (let s = 0; s < MAX_HANDS; s++) {
      const p = this.procs[s];
      const tr = this.tracker.tracks[s];
      const holdMs = Math.min(HAND_HOLD_MS, cfg.lostResetMs);
      if (p.state.present || (tr.active && frame.t >= p.state.lastSeen && frame.t - p.state.lastSeen <= holdMs)) {
        out.hands.push(p.state);
      }
    }
    return out;
  }
}
