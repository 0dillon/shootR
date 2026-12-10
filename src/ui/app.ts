// Application shell: owns tracking, pipeline, input, screens, the render loop,
// keyboard shortcuts, recorder/replay, debug overlay and settings.

import { ConfigStore, safeGet } from '../config';
import { AimMapper, loadCalibration } from '../aim/calibration';
import { AmmoSystem } from '../game/ammo';
import { GesturePipeline, type PipelineOutput } from '../gestures/pipeline';
import { describeCameraError, openCamera } from '../tracking/camera';
import { Tracker } from '../tracking/landmarker';
import type { FrameInput } from '../tracking/types';
import { DebugOverlay } from '../debug/overlay';
import { downloadJson, parseRecording, ReplayPlayer, RollingRecorder } from '../debug/recorder';
import { isValidRoomCode, normalizeRoomCode } from '../net/types';
import { Sfx } from './audio';
import { Character3DStage } from './character3d';
import { Weapon3DView } from './weapon3d';
import { COLORS, drawCameraFrame, drawGrid, Fx } from './fx';
import { InputHub } from './input';
import { SettingsPanel } from './settingsPanel';
import { trackerStatus, type AppCtx, type Screen, type ScreenName } from './screen';
import { MenuScreen, StartScreen, TutorialScreen } from './screens/setup';
import { AimCalScreen } from './screens/aimCal';
import { FireCalScreen, loadFireCal } from './screens/fireCal';
import { PracticeScreen, PrecisionScreen } from './screens/practice';
import { TommyScreen } from './screens/tommy';
import { DuelScreen } from './screens/duel';

export class App implements AppCtx {
  readonly store = new ConfigStore();
  readonly cfg = this.store.value;
  readonly mapper = new AimMapper();
  readonly pipeline: GesturePipeline;
  readonly input: InputHub;
  readonly ammo = new AmmoSystem();
  readonly fx = new Fx();
  readonly sfx = new Sfx();
  readonly stage3d = new Character3DStage();
  readonly weapon3d = new Weapon3DView();
  tracker: Tracker | null = null;
  stream: MediaStream | null = null;
  readonly camVideo: HTMLVideoElement;
  readonly ui: HTMLElement;
  w = window.innerWidth;
  h = window.innerHeight;
  replaying = false;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private statusEl: HTMLElement;
  private screens: Record<ScreenName, Screen>;
  private current: Screen;
  private flow: ScreenName[] = [];
  private pendingRoom: string | null = null;
  private recorder = new RollingRecorder();
  private replay = new ReplayPlayer();
  private overlay: DebugOverlay;
  private settings: SettingsPanel;
  private lastFrame = performance.now();
  private dpr = 1;
  private photoDiagLine = '';

  constructor() {
    this.canvas = document.getElementById('game') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
    this.camVideo = document.getElementById('cam') as HTMLVideoElement;
    this.ui = document.getElementById('screen')!;
    this.statusEl = document.getElementById('status')!;
    this.mapper.model = loadCalibration();
    this.pipeline = new GesturePipeline(this.cfg, this.mapper);
    this.input = new InputHub(this.canvas);
    const shell = document.getElementById('app')!;
    this.overlay = new DebugOverlay(shell, this.cfg, this.camVideo);
    this.settings = new SettingsPanel(shell, this.store, {
      onLoadRecording: (f) => void this.loadReplay(f),
      onTestPhoto: (f) => void this.testPhotoFile(f),
      onRecord: () => this.toggleRecord(),
      onConfidenceChanged: () => void this.tracker?.applyConfidence(),
    });
    this.sfx.enabled = this.cfg.sound;
    let delegate = this.cfg.delegate;
    let twoHands = this.cfg.trackTwoHands;
    this.store.onChange((c) => {
      if (c.trackTwoHands !== twoHands) {
        twoHands = c.trackTwoHands;
        void this.tracker?.applyConfidence();
      }
      if (c.delegate !== delegate) {
        delegate = c.delegate;
        void this.tracker?.setDelegate(c.delegate).catch((e: unknown) => console.error('delegate switch failed', e));
      }
      this.sfx.enabled = c.sound;
      this.applyBodyClasses();
    });
    this.ammo.onReload = (x, y) => {
      this.sfx.reload();
      this.fx.text(x, y, performance.now(), 'RELOADED', COLORS.ammo);
    };

    const room = new URLSearchParams(location.search).get('room');
    if (room && isValidRoomCode(normalizeRoomCode(room))) this.pendingRoom = normalizeRoomCode(room);

    this.screens = {
      start: new StartScreen(this, { startCamera: () => this.startCamera(), mouseOnly: () => this.mouseOnly() }),
      tutorial: new TutorialScreen(this),
      aimcal: new AimCalScreen(this),
      firecal: new FireCalScreen(this),
      menu: new MenuScreen(this, { toggleSettings: () => this.settings.toggle() }),
      practice: new PracticeScreen(this),
      precision: new PrecisionScreen(this),
      tommy: new TommyScreen(this),
      duel: new DuelScreen(this),
    };
    this.current = this.screens.start;
    this.current.enter();
    this.applyBodyClasses();

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('keydown', (e) => this.onKey(e));
    this.statusEl.addEventListener('click', () => this.overlay.toggle());
    this.resize();
    requestAnimationFrame((t) => this.loop(t));
    if (import.meta.env.DEV) (window as unknown as { __shootr: App }).__shootr = this;
  }

  // ---------- lifecycle ----------

  async startCamera(): Promise<void> {
    const start = this.screens.start as StartScreen;
    try {
      this.stream = await openCamera(this.camVideo);
    } catch (e) {
      throw new Error(describeCameraError(e));
    }
    start.setMsg('Loading hand-tracking model…');
    try {
      this.tracker = await Tracker.create(this.cfg);
    } catch (e) {
      throw new Error(`Could not load hand tracking: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.tracker.start(this.camVideo, (f) => this.onTrackerFrame(f));
    this.updateCoverScale();
    this.flow = [];
    if (!safeGet('shootr.tutorial.v1')) this.flow.push('tutorial');
    if (!loadFireCal()) this.flow.push('firecal');
    this.done();
  }

  mouseOnly(): void {
    this.input.mouseMode = true;
    this.flow = [];
    this.done();
  }

  done(): void {
    const next = this.flow.shift();
    if (next) this.go(next);
    else if (this.pendingRoom) {
      const r = this.pendingRoom;
      this.pendingRoom = null;
      this.go('duel', r);
    } else this.go('menu');
  }

  go(name: ScreenName, arg?: unknown): void {
    this.current.exit();
    this.ui.replaceChildren();
    this.fx.clear();
    this.stage3d.clear();
    this.weapon3d.setWeapon('none');
    this.current = this.screens[name];
    this.applyBodyClasses();
    this.current.enter(arg);
  }

  private applyBodyClasses(): void {
    document.body.classList.toggle('show-cam', !!this.stream && this.current.showCamera && this.cfg.showCameraBackground);
    document.body.classList.toggle('mirror-cam', this.cfg.mirrorCamera);
  }

  // ---------- tracking ----------

  private onTrackerFrame(f: FrameInput): void {
    const out = this.process(f);
    this.recorder.keepMs = this.cfg.recordSeconds * 1000;
    this.recorder.push(f, out.events);
  }

  private process(f: FrameInput): PipelineOutput {
    this.updateCoverScale();
    const out = this.pipeline.process(f);
    this.input.feed(out);
    this.overlay.feed(out);
    // Pinch-over-pickup is evaluated per tracking frame, independent of render rate.
    if (this.current.usesAmmo) this.ammo.updatePinches(this.input.pinches(), performance.now(), this.cfg.pinchHoldMs);
    this.current.onFrame?.(out);
    return out;
  }

  /** Save the last few seconds of hand data (always being buffered) to Downloads. */
  private toggleRecord(): void {
    const screen = Object.entries(this.screens).find(([, s]) => s === this.current)?.[0] ?? '?';
    const secs = this.recorder.seconds;
    const rec = this.recorder.snapshot(`screen=${screen} delegate=${this.tracker?.stats.delegate ?? 'none'}`, { ...this.cfg, turnCred: undefined, turnUser: undefined, turnUrl: undefined });
    if (!rec) {
      this.fx.text(this.w / 2, this.h / 2, performance.now(), 'No hand data yet — start the camera first', COLORS.empty);
      return;
    }
    downloadJson(rec, `shootr-landmarks-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    this.sfx.success();
    this.fx.text(this.w / 2, this.h / 2, performance.now(), `Saved the last ${secs.toFixed(0)} s of hand data to Downloads`, COLORS.ammo);
  }

  private async testPhotoFile(file: File): Promise<void> {
    if (!this.tracker) {
      this.tracker = await Tracker.create(this.cfg);
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error('Failed to load image'));
        img.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || 1280;
      canvas.height = img.naturalHeight || 720;
      const c2 = canvas.getContext('2d')!;
      c2.drawImage(img, 0, 0, canvas.width, canvas.height);
      this.tracker.paused = true;
      this.pipeline.reset();
      let lastOut: PipelineOutput | null = null;
      for (let i = 0; i < 6; i++) {
        this.tracker.detectSource(canvas, (f) => {
          lastOut = this.process(f);
        });
      }
      if (!this.overlay.visible) this.overlay.toggle();
      this.settings.toggle(false);
      if (lastOut) {
        const hs = (lastOut as PipelineOutput).hands;
        this.photoDiagLine = hs.length
          ? `photo: hands=${hs.length} yaw=${hs[0].yaw.toFixed(1)}° pitch=${hs[0].pitch.toFixed(1)}°`
          : 'photo: rawHands=0 (no hand detected)';
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private async loadReplay(file: File): Promise<void> {
    let frames: FrameInput[];
    try {
      frames = parseRecording(await file.text());
    } catch (e) {
      alert(`Could not load recording: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    this.settings.toggle(false);
    this.replayFrames(frames);
  }

  /** Feed recorded/synthetic frames through the pipeline in real time (replay mode). */
  replayFrames(frames: FrameInput[], loop = false): void {
    if (this.tracker) this.tracker.paused = true;
    this.pipeline.reset();
    this.replaying = true;
    this.replay.onDone = () => {
      this.replaying = false;
      this.pipeline.reset();
      if (this.tracker) this.tracker.paused = false;
    };
    this.replay.play(frames, (f) => this.process(f), loop);
  }

  stopReplay(): void {
    this.replay.stop();
    this.replay.onDone?.();
  }

  // ---------- input ----------

  private onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) {
      if (e.key === 'Escape') t.blur();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key.toLowerCase()) {
      case 'd':
        this.overlay.toggle();
        break;
      case 'r':
        this.toggleRecord();
        break;
      case 's':
        this.settings.toggle();
        break;
      case 'c':
        if (this.tracker) this.go('aimcal');
        break;
      case 'f':
        this.store.set({ mirrorCamera: !this.cfg.mirrorCamera });
        this.fx.text(this.w / 2, this.h / 2, performance.now(), this.cfg.mirrorCamera ? 'Camera mirrored (normal)' : 'Camera unmirrored (flipped)', COLORS.ready);
        break;
      case 'm':
        if (this.tracker) this.input.mouseMode = !this.input.mouseMode;
        break;
      case 'escape':
        if (this.settings.visible) this.settings.toggle(false);
        else if (this.current !== this.screens.start && this.current !== this.screens.menu) this.go('menu');
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  private updateCoverScale(): void {
    const vw = this.tracker?.stats.videoW || this.camVideo.videoWidth;
    const vh = this.tracker?.stats.videoH || this.camVideo.videoHeight;
    if (vw > 0 && vh > 0) this.mapper.setCoverScale(vw, vh, this.w, this.h);
  }

  private resize(): void {
    const isMobile = Math.min(window.innerWidth, window.innerHeight) < 600;
    this.dpr = Math.min(isMobile ? 1.5 : 2, window.devicePixelRatio || 1);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.input.w = this.w;
    this.input.h = this.h;
    this.weapon3d.resize(this.w, this.h);
    this.updateCoverScale();
  }

  // ---------- render loop ----------

  private loop(now: number): void {
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (this.canvas.width !== Math.round(window.innerWidth * this.dpr)) this.resize();

    const events = this.input.drain();
    this.current.update(dt, now, events);

    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const camBehind = document.body.classList.contains('show-cam') || document.body.classList.contains('in-duel');
    if (camBehind) {
      ctx.clearRect(0, 0, this.w, this.h);
      if (!document.body.classList.contains('in-duel')) {
        drawCameraFrame(ctx, this.w, this.h);
      }
    } else drawGrid(ctx, this.w, this.h, now);

    const [sx, sy] = this.fx.shakeOffset(dt);
    ctx.save();
    ctx.translate(sx, sy);
    this.current.render(ctx, now, dt);
    this.fx.render(ctx, now, this.w, this.h, dt);
    ctx.restore();

    if (this.overlay.visible) this.drawAimDebug(ctx);
    this.overlay.extraLines = [
      `screen ${Object.entries(this.screens).find(([, s]) => s === this.current)?.[0]}  ${this.replaying ? 'REPLAY' : ''}${this.input.mouseMode ? ' MOUSE' : ''}`,
      ...(this.photoDiagLine ? [this.photoDiagLine] : []),
    ];
    this.overlay.render(this.tracker?.stats ?? null);
    this.statusEl.textContent = this.current.status?.() ?? trackerStatus(this, null);
    requestAnimationFrame((t) => this.loop(t));
  }

  private drawAimDebug(ctx: CanvasRenderingContext2D): void {
    for (const h of this.input.hands) {
      const rx = h.aimRaw.x * this.w;
      const ry = h.aimRaw.y * this.h;
      ctx.strokeStyle = 'rgba(255,90,90,0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(rx, ry, 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(62,224,160,0.9)';
      ctx.beginPath();
      ctx.arc(h.aim.x * this.w, h.aim.y * this.h, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
