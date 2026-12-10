// MediaPipe HandLandmarker / FaceDetector wrapper. Runs detection only on new
// video frames (requestVideoFrameCallback, with a currentTime-polling
// fallback) and converts results into reusable FrameInput buffers.

import { FaceDetector, FilesetResolver, HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import type { Config, DelegatePref } from '../config';
import { LM_FLOATS, newHandFrame, type FaceBox, type FrameInput, type HandFrame } from './types';

const HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
const WASM_PATH = `${import.meta.env.BASE_URL}mediapipe-wasm`;

export interface TrackerStats {
  /** Hand detections per second (rolling 1 s). */
  detFps: number;
  /** Mean HandLandmarker.detectForVideo duration (ms). */
  detMs: number;
  /** Estimated capture -> result latency (ms). */
  latencyMs: number;
  delegate: 'GPU' | 'CPU';
  /** Hands in the latest raw MediaPipe result, and when a hand was last returned (performance.now()). */
  rawHands: number;
  lastHandAt: number;
  videoW: number;
  videoH: number;
}

type FrameMeta = { mediaTime: number; captureTime?: number; expectedDisplayTime: number; presentedFrames: number };
type VideoWithRVFC = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: FrameMeta) => void) => number;
};

export class Tracker {
  readonly stats: TrackerStats = { detFps: 0, detMs: 0, latencyMs: 0, delegate: 'GPU', rawHands: 0, lastHandAt: 0, videoW: 0, videoH: 0 };
  /** Most recent face box (normalized, unmirrored) and when it was seen (performance.now()). */
  face: FaceBox | null = null;
  faceSeenAt = 0;
  faceEnabled = false;
  /** While true, live frames are not delivered (replay mode). */
  paused = false;

  private pool: HandFrame[] = [newHandFrame(), newHandFrame()];
  private input: FrameInput = { t: 0, hands: [] };
  private lastTs = 0;
  private lastFrameT = -1;
  private running = false;
  private detTimes: number[] = [];
  private detMsAvg = 0;
  private frameCounter = 0;
  private zeroHandFrames = 0;
  private autoSwitchingCpu = false;
  private faceDetector: FaceDetector | null = null;
  private faceLoading: Promise<void> | null = null;
  private lastMediaTime = -1;

  private constructor(private hands: HandLandmarker, private fileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>, private cfg: Config) {}

  private static async makeHands(fileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>, cfg: Config, pref: DelegatePref): Promise<{ hands: HandLandmarker; delegate: 'GPU' | 'CPU' }> {
    const opts = (delegate: 'GPU' | 'CPU') => ({
      baseOptions: { modelAssetPath: HAND_MODEL, delegate },
      runningMode: 'VIDEO' as const,
      numHands: cfg.trackTwoHands ? 2 : 1,
      minHandDetectionConfidence: cfg.minHandDetectionConfidence,
      minHandPresenceConfidence: cfg.minHandPresenceConfidence,
      minTrackingConfidence: cfg.minTrackingConfidence,
    });
    if (pref === 'CPU') return { hands: await HandLandmarker.createFromOptions(fileset, opts('CPU')), delegate: 'CPU' };
    try {
      return { hands: await HandLandmarker.createFromOptions(fileset, opts('GPU')), delegate: 'GPU' };
    } catch (e) {
      if (pref === 'GPU') throw e;
      console.warn('GPU delegate failed, falling back to CPU', e);
      return { hands: await HandLandmarker.createFromOptions(fileset, opts('CPU')), delegate: 'CPU' };
    }
  }

  static async create(cfg: Config): Promise<Tracker> {
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
    const { hands, delegate } = await Tracker.makeHands(fileset, cfg, cfg.delegate);
    const t = new Tracker(hands, fileset, cfg);
    t.stats.delegate = delegate;
    return t;
  }

  /** Switch inference backend live (recreates the hand landmarker). */
  async setDelegate(pref: DelegatePref): Promise<void> {
    const { hands, delegate } = await Tracker.makeHands(this.fileset, this.cfg, pref);
    const old = this.hands;
    this.hands = hands;
    this.stats.delegate = delegate;
    this.stats.lastHandAt = 0;
    old.close();
  }

  /** Re-apply confidence thresholds (cheap; no model reload). */
  async applyConfidence(): Promise<void> {
    await this.hands.setOptions({
      numHands: this.cfg.trackTwoHands ? 2 : 1,
      minHandDetectionConfidence: this.cfg.minHandDetectionConfidence,
      minHandPresenceConfidence: this.cfg.minHandPresenceConfidence,
      minTrackingConfidence: this.cfg.minTrackingConfidence,
    });
  }

  async enableFace(on: boolean): Promise<void> {
    this.faceEnabled = on;
    if (!on) {
      this.face = null;
      this.faceSeenAt = 0;
      return;
    }
    if (this.faceDetector) return;
    this.faceLoading ??= (async () => {
      const mk = (delegate: 'GPU' | 'CPU') => FaceDetector.createFromOptions(this.fileset, {
        baseOptions: { modelAssetPath: FACE_MODEL, delegate },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.5,
      });
      try {
        this.faceDetector = await mk(this.stats.delegate);
      } catch {
        this.faceDetector = await mk('CPU');
      }
    })();
    await this.faceLoading;
  }

  start(video: HTMLVideoElement, onFrame: (f: FrameInput) => void): void {
    if (this.running) return;
    this.running = true;
    const v = video as VideoWithRVFC;
    if (typeof v.requestVideoFrameCallback === 'function') {
      const loop = (now: number, meta: FrameMeta) => {
        if (!this.running) return;
        this.process(video, now, meta.mediaTime * 1000, meta.captureTime, onFrame);
        v.requestVideoFrameCallback!(loop);
      };
      v.requestVideoFrameCallback(loop);
    } else {
      const poll = () => {
        if (!this.running) return;
        const mt = video.currentTime;
        if (mt !== this.lastMediaTime) {
          this.lastMediaTime = mt;
          this.process(video, performance.now(), mt * 1000, undefined, onFrame);
        }
        requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    }
  }

  stop(): void {
    this.running = false;
  }

  /** Run HandLandmarker on a static canvas/image (for photo diagnostics). */
  detectSource(source: HTMLCanvasElement | HTMLImageElement, onFrame: (f: FrameInput) => void): number {
    this.stats.videoW = source.width || 0;
    this.stats.videoH = source.height || 0;
    let ts = performance.now();
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;
    const res = this.hands.detectForVideo(source, ts);
    this.stats.rawHands = res.landmarks.length;
    if (res.landmarks.length) this.stats.lastHandAt = performance.now();
    onFrame(this.fillInput(res, ts));
    return res.landmarks.length;
  }

  private process(video: HTMLVideoElement, cbNow: number, mediaMs: number, captureTime: number | undefined, onFrame: (f: FrameInput) => void): void {
    if (video.readyState < 2 || video.videoWidth === 0) return;
    this.stats.videoW = video.videoWidth;
    this.stats.videoH = video.videoHeight;
    // MediaPipe requires strictly increasing timestamps.
    let ts = performance.now();
    if (ts <= this.lastTs) ts = this.lastTs + 0.01;
    this.lastTs = ts;

    const t0 = performance.now();
    let res: HandLandmarkerResult;
    try {
      res = this.hands.detectForVideo(video, ts);
    } catch (e) {
      console.error('detectForVideo failed', e);
      return;
    }
    const t1 = performance.now();
    this.stats.rawHands = res.landmarks.length;
    if (res.landmarks.length) {
      this.stats.lastHandAt = t1;
      this.zeroHandFrames = 0;
    } else if (
      this.cfg.delegate === 'auto' &&
      this.stats.delegate === 'GPU' &&
      this.stats.lastHandAt === 0 &&
      !this.autoSwitchingCpu &&
      ++this.zeroHandFrames >= 45
    ) {
      // Some GPU drivers silently return 0 hands; automatically fall back to CPU.
      this.autoSwitchingCpu = true;
      console.warn('GPU delegate returned 0 hands for 45 frames; falling back to CPU');
      void this.setDelegate('CPU').finally(() => {
        this.autoSwitchingCpu = false;
      });
    }
    this.detMsAvg = this.detMsAvg * 0.9 + (t1 - t0) * 0.1;
    this.stats.detMs = this.detMsAvg;
    this.detTimes.push(t1);
    while (this.detTimes.length && this.detTimes[0] < t1 - 1000) this.detTimes.shift();
    this.stats.detFps = this.detTimes.length;
    const cap = captureTime && captureTime > 0 && captureTime <= t1 ? captureTime : cbNow - 8;
    this.stats.latencyMs = this.stats.latencyMs * 0.9 + (t1 - cap) * 0.1;

    // Face detection at ~1/3 of the frame rate while enabled (duels).
    if (this.faceEnabled && this.faceDetector && this.frameCounter++ % 3 === 0) {
      try {
        const fr = this.faceDetector.detectForVideo(video, ts + 0.001);
        const best = fr.detections.sort((a, b) => (b.categories[0]?.score ?? 0) - (a.categories[0]?.score ?? 0))[0];
        const bb = best?.boundingBox;
        if (bb) {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          this.face = { x: bb.originX / vw, y: bb.originY / vh, w: bb.width / vw, h: bb.height / vh, score: best.categories[0]?.score ?? 0 };
          this.faceSeenAt = performance.now();
        } else {
          this.face = null;
        }
      } catch (e) {
        console.warn('face detection failed', e);
      }
    }

    if (this.paused) return;
    // Frame timestamp: video media time when it advances, else callback time.
    let frameT = mediaMs;
    if (!(frameT > this.lastFrameT)) frameT = Math.max(cbNow, this.lastFrameT + 1);
    this.lastFrameT = frameT;

    onFrame(this.fillInput(res, frameT));
  }

  private fillInput(res: HandLandmarkerResult, frameT: number): FrameInput {
    const input = this.input;
    input.t = frameT;
    input.aspect = this.stats.videoW > 0 && this.stats.videoH > 0 ? this.stats.videoW / this.stats.videoH : 16 / 9;
    input.hands.length = 0;
    const n = Math.min(res.landmarks.length, 2);
    for (let i = 0; i < n; i++) {
      const hf = this.pool[i];
      const img = res.landmarks[i];
      const wld = res.worldLandmarks[i];
      if (!img || !wld || img.length * 3 < LM_FLOATS) continue;
      for (let j = 0; j < 21; j++) {
        const a = img[j];
        const b = wld[j];
        hf.image[j * 3] = a.x;
        hf.image[j * 3 + 1] = a.y;
        hf.image[j * 3 + 2] = a.z;
        hf.world[j * 3] = b.x;
        hf.world[j * 3 + 1] = b.y;
        hf.world[j * 3 + 2] = b.z;
      }
      const cat = res.handedness[i]?.[0];
      hf.handed = cat?.categoryName === 'Left' ? 'Left' : 'Right';
      hf.score = cat?.score ?? 0;
      input.hands.push(hf);
    }
    return input;
  }
}
