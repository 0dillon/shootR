// Fire calibration: 3 s of steady aiming (noise floor), then 3 practice
// flicks. Threshold = 60% of the median peak velocity, raised if needed to
// stay well above the measured noise.

import { safeGet, safeSet } from '../../config';
import { computeFireThresholds, FlickPeakDetector, type FireCalResult, type FlickPeak } from '../../aim/fireCalibration';
import type { PipelineOutput } from '../../gestures/pipeline';
import { button } from '../settingsPanel';
import { ICONS } from '../icons';
import { COLORS, drawComicCard } from '../fx';
import { el, gunHand, type AppCtx, type Screen } from '../screen';

const STEADY_MS = 3000;
const FLICKS = 3;
const KEY = 'shootr.firecal.v1';

export function loadFireCal(): FireCalResult | null {
  const raw = safeGet(KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as FireCalResult;
  } catch {
    return null;
  }
}

export class FireCalScreen implements Screen {
  readonly showCamera = true;
  private root: HTMLElement | null = null;
  private phase: 'steady' | 'flicks' | 'result' = 'steady';
  private steadyVels: number[] = [];
  private steadyStart = -1;
  private det = new FlickPeakDetector(120, 30);
  private peaks: FlickPeak[] = [];
  private result: FireCalResult | null = null;
  private lastGunT = -Infinity;

  constructor(private app: AppCtx) {}

  enter(): void {
    this.root = el('div', 'panel top');
    this.app.ui.appendChild(this.root);
    this.restart();
  }

  private restart(): void {
    this.phase = 'steady';
    this.steadyVels = [];
    this.steadyStart = -1;
    this.det.reset();
    this.peaks = [];
    this.result = null;
    this.draw();
  }

  private draw(): void {
    const r = this.root!;
    if (this.phase === 'steady') {
      r.innerHTML = `<h2>Fire calibration · step 1 of 2</h2>
        <p>Point your hand and <b>aim steadily at the centre</b> for 3 seconds. This measures tracking noise so still aiming never fires.</p>`;
    } else if (this.phase === 'flicks') {
      r.innerHTML = `<h2>Fire calibration · step 2 of 2</h2>
        <p>Now do <b>${FLICKS} practice shots</b>: a quick upward flick of your hand (bend at the wrist), then return to aim.</p>
        <p class="big">${this.peaks.map((p) => `${ICONS.check(18)} ${p.peakVel.toFixed(0)}°/s`).join(' &nbsp; ') || '…'}</p>`;
    } else if (this.result) {
      const x = this.result;
      r.innerHTML = `<h2>Fire calibration done</h2>
        <p>Flick threshold <b>${x.flickVelDegS}°/s</b> (your median flick ${x.medianPeak.toFixed(0)}°/s) · minimum rise <b>${x.flickMinAngleDeg}°</b>.</p>
        <p class="dim">Steady-aim noise (99th pct): ${x.noiseP99.toFixed(0)}°/s — threshold is ${(x.flickVelDegS / Math.max(1, x.noiseP99)).toFixed(1)}× above it.</p>
        ${x.raisedForNoise ? '<p class="warn">Threshold was raised above 60% of your flicks to stay clear of tracking noise.</p>' : ''}
        ${x.unreliable ? '<p class="warn">Your flicks are barely faster than the noise. Try sharper upward flicks of the wrist, or better lighting.</p>' : ''}`;
      const row = el('div', 'row');
      row.append(
        button('Accept', () => {
          this.app.store.set({
            flickVelDegS: Math.min(240, x.flickVelDegS),
            flickMinAngleDeg: Math.min(18, x.flickMinAngleDeg),
          });
          safeSet(KEY, JSON.stringify(x));
          this.app.sfx.success();
          this.app.done();
        }, 'primary'),
        button('Retry', () => this.restart()),
      );
      r.appendChild(row);
    }
    if (this.phase !== 'result') {
      const row = el('div', 'row');
      row.append(button('Skip (keep current thresholds)', () => this.app.done()));
      r.appendChild(row);
    }
  }

  exit(): void {
    this.root?.remove();
  }

  onFrame(out: PipelineOutput): void {
    const now = performance.now();
    const h = gunHand(out.hands);
    if (h) this.lastGunT = now;
    if (this.phase === 'steady') {
      if (!h) {
        this.steadyVels = [];
        this.steadyStart = -1;
        return;
      }
      if (this.steadyStart < 0) {
        this.steadyStart = now;
        this.steadyVels = [];
      }
      // ignore the first 300 ms while the hand settles
      if (now - this.steadyStart > 300) this.steadyVels.push(h.pitchVel);
      if (now - this.steadyStart >= STEADY_MS + 300) {
        this.phase = 'flicks';
        this.app.sfx.success();
        this.draw();
      }
    } else if (this.phase === 'flicks') {
      const hand = h ?? out.hands[0];
      if (!hand || now - this.lastGunT > 300) return;
      const pk = this.det.update(out.t, hand.elev, hand.pitchVel);
      if (pk && pk.riseDeg >= 6 && pk.peakVel >= 150) {
        this.peaks.push(pk);
        this.app.sfx.shot();
        this.app.fx.shot(this.app.w / 2, this.app.h / 2, now);
        if (this.peaks.length >= FLICKS) {
          this.result = computeFireThresholds(this.peaks, this.steadyVels);
          this.phase = 'result';
        }
        this.draw();
      }
    }
  }

  update(): void {}

  render(ctx: CanvasRenderingContext2D, now: number): void {
    const { w, h } = this.app;
    ctx.strokeStyle = COLORS.target;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 26, 0, Math.PI * 2);
    ctx.stroke();
    if (this.phase === 'steady' && this.steadyStart >= 0) {
      const prog = Math.min(1, (now - this.steadyStart) / (STEADY_MS + 300));
      ctx.strokeStyle = COLORS.ready;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 36, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2);
      ctx.stroke();
    }
    const g = gunHand(this.app.input.hands);
    const label = !g ? 'Show your hand' : this.phase === 'steady' ? 'Hold steady…' : this.phase === 'flicks' ? `Flick up! (${Math.max(0, g.pitchVel).toFixed(0)}°/s)` : '';
    if (label) {
      ctx.font = '700 16px "Barlow Condensed", system-ui, sans-serif';
      const tw = ctx.measureText(label).width + 24;
      drawComicCard(ctx, w / 2 - tw / 2, h / 2 + 44, tw, 30, 'rgba(20, 22, 27, 0.86)', 8);
      ctx.fillStyle = COLORS.text;
      ctx.textAlign = 'center';
      ctx.fillText(label, w / 2, h / 2 + 65);
    }
  }
}
