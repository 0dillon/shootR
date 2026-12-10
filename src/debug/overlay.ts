// Debug overlay (toggle with D): camera preview + landmarks, state per hand,
// pinch distance, hand lift + its velocity graph (2 s) with the fire
// threshold, detection FPS and latency.

import type { Config } from '../config';
import type { HandState, PipelineOutput } from '../gestures/pipeline';
import type { TrackerStats } from '../tracking/landmarker';
import { HAND_CONNECTIONS } from '../tracking/types';

const W = 360;
const CAM_H = 203;
const GRAPH_H = 130;
const HISTORY_MS = 2000;
const HIST_CAP = 256;

export class DebugOverlay {
  readonly root: HTMLDivElement;
  private cam: HTMLCanvasElement;
  private graph: HTMLCanvasElement;
  private text: HTMLPreElement;
  visible = false;

  // Graph history (primary hand): t, pitch, vel; plus fire markers.
  private ht = new Float64Array(HIST_CAP);
  private hp = new Float64Array(HIST_CAP);
  private hv = new Float64Array(HIST_CAP);
  private hHead = 0;
  private hSize = 0;
  private fires: number[] = [];
  private lastShot: { t: number; source: string } | null = null;
  private lastOut: PipelineOutput | null = null;
  private lastT = 0;
  private procFps = 0;
  private procTimes: number[] = [];
  extraLines: string[] = [];

  constructor(parent: HTMLElement, private cfg: Config, private video: HTMLVideoElement) {
    this.root = document.createElement('div');
    this.root.id = 'debug';
    this.root.hidden = true;
    this.cam = document.createElement('canvas');
    this.cam.width = W;
    this.cam.height = CAM_H;
    this.graph = document.createElement('canvas');
    this.graph.width = W;
    this.graph.height = GRAPH_H;
    this.text = document.createElement('pre');
    this.root.append(this.cam, this.graph, this.text);
    parent.appendChild(this.root);
  }

  toggle(): void {
    this.visible = !this.visible;
    this.root.hidden = !this.visible;
  }

  /** Feed every pipeline output (cheap; runs even when hidden so the graph is ready). */
  feed(out: PipelineOutput): void {
    this.lastOut = out;
    this.lastT = out.t;
    const now = performance.now();
    this.procTimes.push(now);
    while (this.procTimes.length && this.procTimes[0] < now - 1000) this.procTimes.shift();
    this.procFps = this.procTimes.length;
    const h = primaryHand(out.hands);
    if (h) {
      const i = this.hHead;
      this.ht[i] = out.t;
      this.hp[i] = h.elev;
      this.hv[i] = h.pitchVel;
      this.hHead = (i + 1) % HIST_CAP;
      if (this.hSize < HIST_CAP) this.hSize++;
    }
    for (const e of out.events) {
      if (e.type !== 'fire') continue;
      this.fires.push(e.t);
      this.lastShot = { t: e.t, source: e.source };
    }
    while (this.fires.length && this.fires[0] < out.t - HISTORY_MS) this.fires.shift();
  }

  render(stats: TrackerStats | null): void {
    if (!this.visible) return;
    this.drawCam();
    this.drawGraph();
    this.drawText(stats);
  }

  private drawCam(): void {
    const ctx = this.cam.getContext('2d')!;
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, CAM_H);
    if (this.cfg.mirrorCamera) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1); // mirrored preview
    }
    if (this.video.readyState >= 2) ctx.drawImage(this.video, 0, 0, W, CAM_H);
    const out = this.lastOut;
    if (out) {
      for (const h of out.hands) {
        const im = h.image;
        ctx.strokeStyle = h.gun ? '#3ee0a0' : h.pinch ? '#ffd24a' : '#9aa4b2';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (const [a, b] of HAND_CONNECTIONS) {
          ctx.moveTo(im[a * 3] * W, im[a * 3 + 1] * CAM_H);
          ctx.lineTo(im[b * 3] * W, im[b * 3 + 1] * CAM_H);
        }
        ctx.stroke();
        ctx.fillStyle = '#fff';
        for (let j = 0; j < 21; j++) ctx.fillRect(im[j * 3] * W - 1.5, im[j * 3 + 1] * CAM_H - 1.5, 3, 3);
      }
    }
    ctx.restore();
  }

  private drawGraph(): void {
    const ctx = this.graph.getContext('2d')!;
    ctx.fillStyle = '#0b0e13';
    ctx.fillRect(0, 0, W, GRAPH_H);
    const maxV = Math.max(800, this.cfg.flickVelDegS * 1.6);
    const yv = (v: number) => GRAPH_H / 2 - (v / maxV) * (GRAPH_H / 2);
    const yp = (p: number) => GRAPH_H / 2 - (p / 180) * (GRAPH_H / 2);
    const xt = (t: number) => W - ((this.lastT - t) / HISTORY_MS) * W;
    ctx.strokeStyle = '#263040';
    ctx.beginPath();
    ctx.moveTo(0, GRAPH_H / 2);
    ctx.lineTo(W, GRAPH_H / 2);
    ctx.stroke();
    ctx.strokeStyle = '#ff5a5a';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, yv(this.cfg.flickVelDegS));
    ctx.lineTo(W, yv(this.cfg.flickVelDegS));
    ctx.stroke();
    ctx.setLineDash([]);
    const line = (arr: Float64Array, y: (v: number) => number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let first = true;
      for (let k = this.hSize - 1; k >= 0; k--) {
        const i = (this.hHead - 1 - k + HIST_CAP * 2) % HIST_CAP;
        if (this.lastT - this.ht[i] > HISTORY_MS) continue;
        const x = xt(this.ht[i]);
        if (first) ctx.moveTo(x, y(arr[i]));
        else ctx.lineTo(x, y(arr[i]));
        first = false;
      }
      ctx.stroke();
    };
    line(this.hp, yp, '#5aa9ff');
    line(this.hv, yv, '#3ee0a0');
    ctx.fillStyle = '#ffd24a';
    for (const t of this.fires) ctx.fillRect(xt(t) - 1, 0, 2, GRAPH_H);
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillStyle = '#3ee0a0';
    ctx.fillText('lift vel °/s', 4, 12);
    ctx.fillStyle = '#5aa9ff';
    ctx.fillText('hand lift °', 90, 12);
    ctx.fillStyle = '#ff5a5a';
    ctx.fillText(`fire ≥ ${this.cfg.flickVelDegS}`, 172, 12);
    ctx.fillStyle = '#ffd24a';
    ctx.fillText('| shot', 262, 12);
  }

  private drawText(stats: TrackerStats | null): void {
    const L: string[] = [];
    if (stats) {
      L.push(`detect ${stats.detFps} fps  ${stats.detMs.toFixed(1)} ms  ${stats.delegate}  ${stats.videoW}x${stats.videoH}`);
      L.push(`latency ≈ ${stats.latencyMs.toFixed(0)} ms (capture→landmarks)`);
      const ago = stats.lastHandAt ? `${((performance.now() - stats.lastHandAt) / 1000).toFixed(1)} s ago` : 'never';
      L.push(`MediaPipe raw hands: ${stats.rawHands} · last hand seen: ${ago}`);
    }
    L.push(`pipeline ${this.procFps} fps`);
    const out = this.lastOut;
    if (out) {
      if (out.hands.length === 0) L.push('no hands');
      for (const h of out.hands) {
        L.push(`— hand #${h.id} ${h.handed}  ${poseLabel(h)}`);
        L.push(`pinch ${h.pinchDist.toFixed(2)}${h.pinch ? ' ●' : ''} (starts < ${this.cfg.pinchEnter}) · index reach ${h.indexReach.toFixed(2)} (needs > ${this.cfg.pinchMinReach})`);
        L.push(`lift ${h.elev.toFixed(1)}° · 3D palm yaw ${h.yaw.toFixed(1)}° pitch ${h.pitch.toFixed(1)}° elev ${h.worldElev.toFixed(1)}° · vel ${h.pitchVel.toFixed(0)}°/s (fire ≥ ${this.cfg.flickVelDegS})`);
        L.push(`aim raw ${(h.aimRaw.x * 100).toFixed(1)},${(h.aimRaw.y * 100).toFixed(1)}  filt ${(h.aim.x * 100).toFixed(1)},${(h.aim.y * 100).toFixed(1)} %`);
      }
    }
    if (this.lastShot) L.push(`last shot: ${this.lastShot.source} detector, ${((this.lastT - this.lastShot.t) / 1000).toFixed(1)} s ago`);
    L.push(...this.extraLines);
    L.push('keys: D debug · R save last seconds of hand data · S settings · M mouse');
    this.text.textContent = L.join('\n');
  }
}

export function poseLabel(h: HandState): string {
  if (h.pinch) return `PINCH ${h.pinchHeldMs.toFixed(0)}ms`;
  return 'AIM';
}

/** Hand used for aiming: the one visible (and not pinching) longest, else any. */
export function primaryHand(hands: HandState[]): HandState | null {
  let best: HandState | null = null;
  for (const h of hands) {
    if (!best) best = h;
    else if (h.gun && (!best.gun || h.gunSince > best.gunSince)) best = h;
  }
  return best;
}
