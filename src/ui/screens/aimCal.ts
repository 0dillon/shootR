// Aim calibration: point at 5 (or 9) targets and hold steady ~1 s each.
// Fits the feature -> screen mapping, reports leave-one-out error, and offers
// to redo the worst point if the error is high.

import { AimMapper, calibrationTargets, fitCalibration, median, NUM_FEATURES, saveCalibration, type CalModel, type CalPoint } from '../../aim/calibration';
import { button } from '../settingsPanel';
import { COLORS, drawComicCard, drawCrosshair } from '../fx';
import { drawPointers, drawSkeletons, el, gunHand, type AppCtx, type Screen } from '../screen';

const HOLD_MS = 1000;
const STEADY_WINDOW = 8;
const MAX_TIP_DEV = 0.03; // normalized image
/** Thresholds at 1080p for accepting a calibration without warning. */
const GOOD_MEAN_PX = 35;
const GOOD_WORST_PX = 70;

export class AimCalScreen implements Screen {
  readonly showCamera = true;
  private root: HTMLElement | null = null;
  private instr: HTMLElement | null = null;
  private count: 5 | 9 = 5;
  private targets: Array<[number, number]> = [];
  private points: Array<CalPoint | null> = [];
  private queue: number[] = [];
  private current = -1;
  private samples: number[][] = [];
  private holdStart = -1;
  private state: 'collect' | 'result' = 'collect';
  private model: CalModel | null = null;
  private appearAt = 0;
  private preview = new AimMapper();
  private previewOut = { x: 0, y: 0 };

  constructor(private app: AppCtx) {}

  enter(): void {
    this.root = el('div', 'panel top');
    this.instr = el('div');
    this.root.appendChild(this.instr);
    this.app.ui.appendChild(this.root);
    this.begin(this.count);
  }

  private begin(count: 5 | 9): void {
    this.count = count;
    this.targets = calibrationTargets(count);
    this.points = this.targets.map(() => null);
    this.queue = this.targets.map((_, i) => i);
    this.state = 'collect';
    this.model = null;
    this.nextPoint();
  }

  private nextPoint(): void {
    this.current = this.queue.shift() ?? -1;
    this.samples = [];
    this.holdStart = -1;
    this.appearAt = performance.now();
    if (this.current < 0) this.fit();
    else this.renderInstr();
  }

  private renderInstr(): void {
    if (!this.instr) return;
    const done = this.points.filter(Boolean).length;
    this.instr.innerHTML = `<h2>Aim calibration</h2>
      <p><b>Move your hand so the crosshair sits on the target</b> (any finger pose — the crosshair follows where your hand is, like a mouse) and hold steady until the ring fills.</p>
      <p class="dim">Point ${Math.min(done + 1, this.targets.length)} / ${this.targets.length} · keep your arm relaxed in your normal playing position</p>`;
    const row = el('div', 'row');
    row.append(
      button(this.count === 5 ? 'Use 9 points (more accurate)' : 'Use 5 points', () => this.begin(this.count === 5 ? 9 : 5)),
      button('Cancel', () => this.app.go('menu')),
    );
    this.instr.appendChild(row);
  }

  private fit(): void {
    const pts = this.points.filter((p): p is CalPoint => p !== null);
    this.state = 'result';
    try {
      this.model = fitCalibration(pts, this.app.w, this.app.h);
    } catch (e) {
      this.instr!.innerHTML = `<h2>Calibration failed</h2><p class="err">${String(e)}</p>`;
      this.instr!.appendChild(button('Retry', () => this.begin(this.count), 'primary'));
      return;
    }
    const m = this.model;
    const scale = 1080 / this.app.h;
    const errs = m.looPx.map((e) => e * scale);
    const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
    const worstI = errs.indexOf(Math.max(...errs));
    const inverted = m.kind === 'separable' && (m.wx[1] <= 0 || m.wy[1] <= 0);
    const good = !inverted && mean <= GOOD_MEAN_PX && errs[worstI] <= GOOD_WORST_PX;
    const i = this.instr!;
    i.innerHTML = `<h2>Calibration ${inverted ? 'looks inverted' : good ? 'looks good' : 'could be better'}</h2>
      <p>Estimated aim error (leave-one-out, at 1080p): <b>${mean.toFixed(0)} px</b> average, worst point ${errs[worstI].toFixed(0)} px.</p>
      ${inverted ? '<p class="warn">Direction came out inverted — press <b>F</b> to flip left/right if your camera is already mirrored, then click Redo all.</p>' : good ? '' : '<p class="warn">The worst point (highlighted) is far off. Redo it, holding your hand the way you will actually play.</p>'}
      <p class="dim small">Tip: validate in the Precision drill afterwards — its average error should be ≤ 40 px.</p>`;
    const row = el('div', 'row');
    const redoWorst = button(`Redo worst point`, () => {
      this.state = 'collect';
      this.points[worstI] = null;
      this.queue = [worstI];
      this.nextPoint();
    }, good ? '' : 'primary');
    row.append(
      button('Accept', () => {
        saveCalibration(m);
        this.app.mapper.model = m;
        this.app.sfx.success();
        this.app.done();
      }, good ? 'primary' : ''),
      redoWorst,
      button('Redo all', () => this.begin(this.count)),
    );
    i.appendChild(row);
  }

  exit(): void {
    this.root?.remove();
  }

  update(_dt: number, now: number): void {
    if (this.state !== 'collect' || this.current < 0) return;
    const h = gunHand(this.app.input.hands);
    if (!h || !this.app.input.handsFresh || now - this.appearAt < 400) {
      this.samples = [];
      this.holdStart = -1;
      return;
    }
    const f = Array.from(h.features);
    // Only add a sample when the tracker produced a new frame.
    const last = this.samples[this.samples.length - 1];
    if (last && last.every((v, k) => v === f[k])) return;
    this.samples.push(f);
    const recent = this.samples.slice(-STEADY_WINDOW);
    if (recent.length >= 3 && !steady(recent)) {
      this.samples = [f];
      this.holdStart = now;
      return;
    }
    if (this.holdStart < 0) this.holdStart = now;
    if (now - this.holdStart >= HOLD_MS && this.samples.length >= 8) {
      const feat = Array.from({ length: NUM_FEATURES }, (_, k) => median(this.samples.map((s) => s[k])));
      const [tx, ty] = this.targets[this.current];
      this.points[this.current] = { tx, ty, feat };
      this.app.sfx.success();
      this.nextPoint();
    } else if (this.samples.length % 6 === 0) this.app.sfx.tick();
  }

  render(ctx: CanvasRenderingContext2D, now: number): void {
    const { w, h } = this.app;
    drawSkeletons(ctx, this.app);
    if (this.state === 'collect' && this.current >= 0) {
      drawPointers(ctx, this.app, null);
      const [tx, ty] = this.targets[this.current];
      const x = tx * w;
      const y = ty * h;
      const prog = this.holdStart >= 0 ? Math.min(1, (now - this.holdStart) / HOLD_MS) : 0;
      ctx.strokeStyle = COLORS.target;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = COLORS.targetRing;
      ctx.beginPath();
      ctx.arc(x, y, 6 + Math.sin(now / 150) * 1.5, 0, Math.PI * 2);
      ctx.fill();
      if (prog > 0) {
        ctx.strokeStyle = COLORS.ready;
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(x, y, 34, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2);
        ctx.stroke();
      }
      const g = gunHand(this.app.input.hands);
      const lbl = g ? (prog > 0 ? 'Hold steady…' : 'Point here') : 'Show hand';
      ctx.font = '700 15px "Barlow Condensed", system-ui, sans-serif';
      const tw = ctx.measureText(lbl).width + 22;
      drawComicCard(ctx, x - tw / 2, y + 42, tw, 28, 'rgba(20, 22, 27, 0.86)', 8);
      ctx.fillStyle = COLORS.text;
      ctx.textAlign = 'center';
      ctx.fillText(lbl, x, y + 61);
      // done points
      for (let i = 0; i < this.targets.length; i++) {
        if (!this.points[i]) continue;
        ctx.fillStyle = COLORS.green;
        ctx.strokeStyle = COLORS.ink;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(this.targets[i][0] * w, this.targets[i][1] * h, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (this.state === 'result' && this.model) {
      const m = this.model;
      const worst = m.looPx.indexOf(Math.max(...m.looPx));
      m.points.forEach((p, i) => {
        const x = p.tx * w;
        const y = p.ty * h;
        const r = Math.max(6, m.looPx[i]);
        ctx.strokeStyle = i === worst ? COLORS.empty : COLORS.ready;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = COLORS.text;
        ctx.font = '13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${((m.looPx[i] * 1080) / h).toFixed(0)}px`, x, y + r + 16);
      });
      // Live preview with the new model.
      const g = gunHand(this.app.input.hands);
      if (g) {
        this.preview.model = m;
        this.preview.map(g.features, this.previewOut);
        drawCrosshair(ctx, this.previewOut.x * w, this.previewOut.y * h, COLORS.pinch);
      }
    }
  }

  status(): string | null {
    return this.state === 'collect' ? null : 'Calibration preview: the yellow crosshair uses the new calibration';
  }
}

function steady(samples: number[][]): boolean {
  const n = samples.length;
  const mean = [0, 0, 0, 0];
  for (const s of samples) for (let k = 0; k < 4; k++) mean[k] += s[k] / n;
  for (const s of samples) {
    if (Math.abs(s[2] - mean[2]) > MAX_TIP_DEV || Math.abs(s[3] - mean[3]) > MAX_TIP_DEV) return false;
  }
  return true;
}
