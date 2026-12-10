// Central tunable configuration. Every threshold used by the tracking/gesture
// pipeline lives here so it can be tuned live from the settings panel and
// persisted to localStorage. The schema below drives the settings UI.

export type DelegatePref = 'auto' | 'GPU' | 'CPU';

export interface Config {
  // --- tracking ---
  delegate: DelegatePref;
  trackTwoHands: boolean;
  minHandDetectionConfidence: number;
  minHandPresenceConfidence: number;
  minTrackingConfidence: number;
  lostResetMs: number;
  trackMatchDist: number;
  // --- aim filtering ---
  euroMinCutoff: number;
  euroBeta: number;
  euroDCutoff: number;
  // --- firing ---
  flickVelDegS: number;
  flickMinAngleDeg: number;
  flickWindowMs: number;
  flickStartVelDegS: number;
  refractoryMs: number;
  returnTolDeg: number;
  rearmVelDegS: number;
  minShotIntervalMs: number;
  fingerFlick: boolean;
  thumbTrigger: boolean;
  // --- pinch / reload ---
  pinchEnter: number;
  pinchExit: number;
  pinchEnterFrames: number;
  pinchMinReach: number;
  pinchHoldMs: number;
  // --- misc ---
  recordSeconds: number;
  showCameraBackground: boolean;
  mirrorCamera: boolean;
  sound: boolean;
  turnUrl: string;
  turnUser: string;
  turnCred: string;
}

export const DEFAULT_CONFIG: Readonly<Config> = Object.freeze({
  delegate: 'auto' as DelegatePref,
  trackTwoHands: false,
  minHandDetectionConfidence: 0.2,
  minHandPresenceConfidence: 0.2,
  minTrackingConfidence: 0.15,
  lostResetMs: 320,
  trackMatchDist: 0.35,

  euroMinCutoff: 0.45,
  euroBeta: 4.5,
  euroDCutoff: 0.6,

  flickVelDegS: 195,
  flickMinAngleDeg: 14,
  flickWindowMs: 220,
  flickStartVelDegS: 60,
  refractoryMs: 360,
  returnTolDeg: 7,
  rearmVelDegS: 50,
  minShotIntervalMs: 260,
  fingerFlick: false,
  thumbTrigger: false,

  pinchEnter: 0.48,
  pinchExit: 0.65,
  pinchEnterFrames: 2,
  pinchMinReach: 0.96,
  pinchHoldMs: 120,

  recordSeconds: 15,
  showCameraBackground: true,
  mirrorCamera: true,
  sound: true,
  turnUrl: '',
  turnUser: '',
  turnCred: '',
});

export type ConfigKey = keyof Config;

export interface RangeField {
  key: ConfigKey;
  kind: 'range';
  label: string;
  group: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  help: string;
}
export interface BoolField { key: ConfigKey; kind: 'bool'; label: string; group: string; help: string }
export interface SelectField { key: ConfigKey; kind: 'select'; label: string; group: string; options: string[]; help: string }
export interface TextField { key: ConfigKey; kind: 'text'; label: string; group: string; help: string; secret?: boolean }
export type Field = RangeField | BoolField | SelectField | TextField;

const r = (key: ConfigKey, group: string, label: string, min: number, max: number, step: number, help: string, unit?: string): RangeField =>
  ({ key, kind: 'range', group, label, min, max, step, help, unit });

export const CONFIG_SCHEMA: Field[] = [
  { key: 'delegate', kind: 'select', group: 'Tracking', label: 'Inference backend', options: ['auto', 'GPU', 'CPU'], help: 'auto = GPU with CPU fallback. If hands are never detected (debug overlay shows raw hands 0), try CPU: some graphics drivers make the GPU path return nothing.' },
  { key: 'trackTwoHands', kind: 'bool', group: 'Tracking', label: 'Track two hands', help: 'Off = 1 hand, much faster: with 2 enabled and only one hand visible, MediaPipe re-runs its expensive palm search every frame.' },
  r('minHandDetectionConfidence', 'Tracking', 'Hand detection confidence', 0.1, 0.95, 0.05, 'MediaPipe palm detector minimum score. Higher = fewer false hands, slower re-acquire.'),
  r('minHandPresenceConfidence', 'Tracking', 'Hand presence confidence', 0.1, 0.95, 0.05, 'Minimum landmark-model presence score before a hand is reported.'),
  r('minTrackingConfidence', 'Tracking', 'Tracking confidence', 0.1, 0.95, 0.05, 'Below this MediaPipe re-runs palm detection instead of tracking.'),
  r('lostResetMs', 'Tracking', 'Lost-hand reset', 50, 1000, 10, 'If a hand is missing for longer than this, its gesture buffers and filters are reset.', 'ms'),
  r('trackMatchDist', 'Tracking', 'Hand match distance', 0.05, 0.6, 0.01, 'Max wrist movement (fraction of image) between frames to keep the same hand identity.'),

  r('euroMinCutoff', 'Aim', 'One Euro min cutoff', 0.05, 5, 0.05, 'Lower = steadier crosshair when still, more lag.', 'Hz'),
  r('euroBeta', 'Aim', 'One Euro beta', 0, 20, 0.1, 'Higher = less lag during fast motion (speed-dependent cutoff).'),
  r('euroDCutoff', 'Aim', 'One Euro derivative cutoff', 0.1, 5, 0.1, 'Cutoff for the speed estimate used by beta.', 'Hz'),

  r('flickVelDegS', 'Fire', 'Flick velocity threshold', 50, 1500, 5, 'How fast the hand must tip up to fire (knuckles rising above the wrist in the camera image, as a wrist angle). Set by fire calibration.', '°/s'),
  r('flickMinAngleDeg', 'Fire', 'Flick minimum angle', 3, 60, 1, 'Minimum hand tip-up inside the window, so jitter spikes cannot fire.', '°'),
  r('flickWindowMs', 'Fire', 'Flick window', 100, 500, 10, 'Ring-buffer window used to measure the pitch rise and find motion start.', 'ms'),
  r('flickStartVelDegS', 'Fire', 'Motion-start velocity', 10, 300, 5, 'Walking back from the trigger, the flick is considered started at the last sample slower than this; the shot uses the aim from that moment.', '°/s'),
  r('refractoryMs', 'Fire', 'Refractory time', 100, 1000, 10, 'After a shot, re-arm when this has passed OR pitch is back near pre-flick (and motion has slowed).', 'ms'),
  r('returnTolDeg', 'Fire', 'Return tolerance', 2, 40, 1, 'How close to the pre-flick pitch counts as "returned".', '°'),
  r('rearmVelDegS', 'Fire', 'Re-arm velocity', 10, 400, 5, 'Detector only re-arms once upward speed is below this, preventing double fires.', '°/s'),
  r('minShotIntervalMs', 'Fire', 'Min shot interval', 50, 600, 10, 'Hard per-hand limit between shots.', 'ms'),
  { key: 'fingerFlick', kind: 'bool', group: 'Fire', label: 'Also fire on index-finger flicks', help: 'Off by default: fingertips are the noisiest landmarks, and relaxing or straightening the index (e.g. after a pinch) looks like a finger flick. When on, a flick of just the extended index finger also fires.' },
  { key: 'thumbTrigger', kind: 'bool', group: 'Fire', label: 'Also fire on thumb trigger drop', help: 'When pointing a finger-gun (extended index), sharply dropping your thumb down toward your index knuckle fires a shot.' },

  r('pinchEnter', 'Reload', 'Pinch enter below', 0.05, 0.6, 0.01, 'Thumb-tip to index-tip distance ÷ palm width (index-to-pinky knuckle) to start a pinch. Palm width is used because it stays reliable when the hand points at the camera.'),
  r('pinchExit', 'Reload', 'Pinch exit above', 0.1, 0.9, 0.01, 'Distance above which an active pinch is released (hysteresis).'),
  r('pinchEnterFrames', 'Reload', 'Pinch enter frames', 1, 8, 1, 'Consecutive frames under the enter threshold to start a pinch.'),
  r('pinchMinReach', 'Reload', 'Pinch: index reach above', 0.8, 1.8, 0.05, 'Index tip must reach at least this far out (tip-to-wrist ÷ knuckle-to-wrist distance) for a pinch, so a fist with the thumb over the fingers is not a pinch. Fist ≈ 0.8, pinch ≈ 1.5.'),
  r('pinchHoldMs', 'Reload', 'Pinch hold time', 0, 800, 10, 'How long a pinch must be held with the crosshair over a pickup to grab it.', 'ms'),

  r('recordSeconds', 'Debug', 'Saved hand data length', 2, 60, 1, 'Hand data is buffered continuously; R saves this many seconds back from the moment you press it.', 's'),
  { key: 'showCameraBackground', kind: 'bool', group: 'Display', label: 'Show camera behind game', help: 'Dim mirrored camera feed behind the practice range.' },
  { key: 'mirrorCamera', kind: 'bool', group: 'Display', label: 'Mirror camera left/right (F)', help: 'Flip horizontal direction. Turn off (or press F) if your webcam already mirrors the image and the crosshair moves opposite your hand.' },
  { key: 'sound', kind: 'bool', group: 'Display', label: 'Sound effects', help: 'Synthesized WebAudio effects.' },
  { key: 'turnUrl', kind: 'text', group: 'Network', label: 'TURN server URL', help: 'Optional, e.g. turn:turn.example.com:3478. Needed on strict NATs.' },
  { key: 'turnUser', kind: 'text', group: 'Network', label: 'TURN username', help: '' },
  { key: 'turnCred', kind: 'text', group: 'Network', label: 'TURN credential', help: '', secret: true },
];

const STORAGE_KEY = 'shootr.config.v2';

export function safeGet(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
export function safeSet(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

/**
 * Mutable config store. `value` is a single long-lived object that is mutated
 * in place, so hot paths can hold a reference without re-reading.
 */
export class ConfigStore {
  readonly value: Config;
  private listeners = new Set<(c: Config) => void>();

  constructor(initial?: Partial<Config>, private persist = true) {
    this.value = { ...DEFAULT_CONFIG };
    if (persist) {
      const raw = safeGet(STORAGE_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as Partial<Config>;
          for (const k of Object.keys(DEFAULT_CONFIG) as ConfigKey[]) {
            if (k in parsed && typeof parsed[k] === typeof DEFAULT_CONFIG[k]) {
              (this.value as unknown as Record<string, unknown>)[k] = parsed[k];
            }
          }
          // Upgrade untouched legacy filter / confidence defaults
          if (
            (parsed.euroMinCutoff === 1.2 && parsed.euroBeta === 3 && parsed.euroDCutoff === 1) ||
            (parsed.euroMinCutoff === 0.35 && parsed.euroBeta === 2 && parsed.euroDCutoff === 0.4) ||
            (parsed.euroMinCutoff === 0.28 && parsed.euroBeta === 2.2 && parsed.euroDCutoff === 0.35) ||
            (parsed.euroMinCutoff === 0.55 && parsed.euroBeta === 3 && parsed.euroDCutoff === 0.6) ||
            (parsed.euroMinCutoff === 0.85 && parsed.euroBeta === 4.5 && parsed.euroDCutoff === 1) ||
            (parsed.euroMinCutoff === 0.6 && parsed.euroBeta === 6 && parsed.euroDCutoff === 1) ||
            (parsed.euroMinCutoff === 0.3 && parsed.euroBeta === 6.5 && parsed.euroDCutoff === 0.6) ||
            (parsed.euroMinCutoff === 0.26 && parsed.euroBeta === 7 && parsed.euroDCutoff === 0.45) ||
            (parsed.euroMinCutoff === 0.75 && parsed.euroBeta === 4.5 && parsed.euroDCutoff === 0.8) ||
            (parsed.euroMinCutoff === 0.22 && parsed.euroBeta === 3.5 && parsed.euroDCutoff === 0.4)
          ) {
            this.value.euroMinCutoff = DEFAULT_CONFIG.euroMinCutoff;
            this.value.euroBeta = DEFAULT_CONFIG.euroBeta;
            this.value.euroDCutoff = DEFAULT_CONFIG.euroDCutoff;
          }
          if (parsed.lostResetMs === 200 && parsed.trackMatchDist === 0.25) {
            this.value.lostResetMs = DEFAULT_CONFIG.lostResetMs;
            this.value.trackMatchDist = DEFAULT_CONFIG.trackMatchDist;
          }
          if (
            (parsed.minHandDetectionConfidence === 0.3 && parsed.minHandPresenceConfidence === 0.3 && parsed.minTrackingConfidence === 0.25) ||
            (parsed.minHandDetectionConfidence === 0.4 && parsed.minHandPresenceConfidence === 0.35)
          ) {
            this.value.minHandDetectionConfidence = DEFAULT_CONFIG.minHandDetectionConfidence;
            this.value.minHandPresenceConfidence = DEFAULT_CONFIG.minHandPresenceConfidence;
            this.value.minTrackingConfidence = DEFAULT_CONFIG.minTrackingConfidence;
          }
          if (
            (parsed.pinchEnter === 0.25 && parsed.pinchExit === 0.4) ||
            (parsed.pinchEnter === 0.4 && parsed.pinchExit === 0.6) ||
            (parsed.pinchEnter === 0.5 && parsed.pinchExit === 0.72) ||
            (parsed.pinchEnter === 0.38 && parsed.pinchExit === 0.55)
          ) {
            this.value.pinchEnter = DEFAULT_CONFIG.pinchEnter;
            this.value.pinchExit = DEFAULT_CONFIG.pinchExit;
            this.value.pinchEnterFrames = DEFAULT_CONFIG.pinchEnterFrames;
            this.value.pinchMinReach = DEFAULT_CONFIG.pinchMinReach;
            this.value.pinchHoldMs = DEFAULT_CONFIG.pinchHoldMs;
          }
          if (parsed.recordSeconds === 10) this.value.recordSeconds = DEFAULT_CONFIG.recordSeconds;
          if (
            (parsed.flickVelDegS === 250 && parsed.flickMinAngleDeg === 15) ||
            (parsed.flickVelDegS === 195 && parsed.flickMinAngleDeg === 13) ||
            (parsed.flickVelDegS === 175 && parsed.flickMinAngleDeg === 11) ||
            (parsed.flickVelDegS === 190 && parsed.flickMinAngleDeg === 14) ||
            (parsed.flickVelDegS === 165 && parsed.flickMinAngleDeg === 12) ||
            (parsed.flickVelDegS === 145 && parsed.flickMinAngleDeg === 10)
          ) {
            this.value.flickVelDegS = DEFAULT_CONFIG.flickVelDegS;
            this.value.flickMinAngleDeg = DEFAULT_CONFIG.flickMinAngleDeg;
            this.value.flickWindowMs = DEFAULT_CONFIG.flickWindowMs;
            this.value.flickStartVelDegS = DEFAULT_CONFIG.flickStartVelDegS;
            this.value.refractoryMs = DEFAULT_CONFIG.refractoryMs;
            this.value.returnTolDeg = DEFAULT_CONFIG.returnTolDeg;
            this.value.rearmVelDegS = DEFAULT_CONFIG.rearmVelDegS;
            this.value.minShotIntervalMs = DEFAULT_CONFIG.minShotIntervalMs;
          }
          // Guard against runaway thresholds saved by uncapped mobile fire calibration.
          if (this.value.flickVelDegS > 240) this.value.flickVelDegS = DEFAULT_CONFIG.flickVelDegS;
          if (this.value.flickMinAngleDeg > 18) this.value.flickMinAngleDeg = DEFAULT_CONFIG.flickMinAngleDeg;
        } catch {
          /* ignore corrupt settings */
        }
      }
    }
    if (initial) Object.assign(this.value, initial);
  }

  set(patch: Partial<Config>): void {
    Object.assign(this.value, patch);
    this.save();
    for (const l of this.listeners) l(this.value);
  }

  reset(): void {
    this.set({ ...DEFAULT_CONFIG });
  }

  onChange(cb: (c: Config) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private save(): void {
    if (this.persist) safeSet(STORAGE_KEY, JSON.stringify(this.value));
  }
}

export function testConfig(patch: Partial<Config> = {}): Config {
  return { ...DEFAULT_CONFIG, ...patch };
}
