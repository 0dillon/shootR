// Start, tutorial and menu screens.
// Clean indoor shooting range UI with a 3-point rage slider for mode selection.

import { ICONS } from '../icons';
import { RageFace } from '../rageFace';
import { drawPointers, drawSkeletons, el, type AppCtx, type Screen } from '../screen';
import type { InputEvent } from '../input';

function iconButton(iconHtml: string, label: string, onClick: () => void, cls = '', title = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  if (cls) b.className = cls;
  if (title) b.title = title;
  b.innerHTML = label ? `${iconHtml}<span>${label}</span>` : iconHtml;
  b.addEventListener('click', onClick);
  return b;
}

export class StartScreen implements Screen {
  readonly showCamera = false;
  private root: HTMLElement | null = null;
  private msg: HTMLElement | null = null;

  constructor(private app: AppCtx, private actions: { startCamera(): Promise<void>; mouseOnly(): void }) {}

  enter(arg?: unknown): void {
    const p = el('div', 'panel center hero');
    p.innerHTML = `
      <div class="comic-logo">
        <div class="logo-badge">${ICONS.brandTarget(30)}</div>
        <h1 class="brand-title">SHOOTR</h1>
      </div>
      <div class="tagline">Finger guns. Zero mercy.</div>`;

    const actions = el('div', 'row');
    const start = iconButton(
      ICONS.camera(18),
      'Camera',
      () => {
        this.app.sfx.unlock();
        start.disabled = true;
        this.setMsg('Waking up camera…', false, true);
        this.actions.startCamera().catch((e: unknown) => {
          start.disabled = false;
          this.setMsg(e instanceof Error ? e.message : String(e), true, false);
        });
      },
      'primary',
    );
    const mouse = iconButton(
      ICONS.mouse(18),
      'Mouse',
      () => {
        this.app.sfx.unlock();
        this.actions.mouseOnly();
      },
      'sunny',
    );
    actions.append(start, mouse);

    this.msg = el('div', 'loader');
    p.append(actions, this.msg);
    this.app.ui.appendChild(p);
    this.root = p;
    if (typeof arg === 'string') this.setMsg(arg, true, false);
  }

  setMsg(text: string, err = false, loading = !err && text.length > 0): void {
    if (!this.msg) return;
    this.msg.classList.toggle('err', err);
    if (!text) {
      this.msg.innerHTML = '';
      return;
    }
    this.msg.innerHTML = loading
      ? `<div class="loader-text">${text}</div><div class="loader-track"><div class="loader-bar"></div></div>`
      : `<div class="loader-text">${text}</div>`;
  }

  exit(): void {
    this.root?.remove();
  }
  update(): void {}
  render(): void {}
  status(): string {
    return '';
  }
}

export class TutorialScreen implements Screen {
  readonly showCamera = true;
  private root: HTMLElement | null = null;
  private checks: Record<'hand' | 'fire' | 'pinch', HTMLElement> | null = null;
  private got = { hand: false, fire: false, pinch: false };
  private next: HTMLButtonElement | null = null;

  constructor(private app: AppCtx) {}

  enter(): void {
    this.got = { hand: false, fire: false, pinch: false };
    const p = el('div', 'panel side');
    p.innerHTML = `<h2>Quick controls</h2>
      <ol class="howto">
        <li><b>Point</b> — aim with your index finger</li>
        <li><b>Flick up</b> — snap your wrist to shoot</li>
        <li><b>Pinch</b> — grab floating ammo to reload</li>
      </ol>`;
    const list = el('ul', 'checks');
    const mk = (label: string) => {
      const li = el('li', '', `<span class="tick">${ICONS.circle(16)}</span><span>${label}</span>`);
      list.appendChild(li);
      return li;
    };
    this.checks = {
      hand: mk('Hand spotted'),
      fire: mk('Flick shot'),
      pinch: mk('Pinch hold'),
    };
    const row = el('div', 'row');
    this.next = iconButton(
      ICONS.play(15),
      "Let's go",
      () => {
        try {
          localStorage.setItem('shootr.tutorial.v1', '1');
        } catch {
          /* ignore */
        }
        this.app.done();
      },
      'primary',
    );
    this.next.disabled = true;
    const skip = iconButton('', 'Skip', () => this.app.done());
    row.append(this.next, skip);
    p.append(list, row);
    this.app.ui.appendChild(p);
    this.root = p;
  }

  exit(): void {
    this.root?.remove();
  }

  update(_dt: number, _now: number, events: InputEvent[]): void {
    const hands = this.app.input.hands;
    if (this.app.input.handsFresh && hands.length) this.got.hand = true;
    if (events.some((e) => e.type === 'fire')) this.got.fire = true;
    if (events.some((e) => e.type === 'pinchHold')) this.got.pinch = true;
    if (this.checks) {
      for (const k of ['hand', 'fire', 'pinch'] as const) {
        const li = this.checks[k];
        const ok = this.got[k];
        if (ok !== li.classList.contains('ok')) {
          li.classList.toggle('ok', ok);
          li.querySelector('.tick')!.innerHTML = ok ? ICONS.check(16) : ICONS.circle(16);
        }
      }
    }
    if (this.next) this.next.disabled = !(this.got.fire && this.got.pinch);
  }

  render(ctx: CanvasRenderingContext2D): void {
    drawSkeletons(ctx, this.app);
    drawPointers(ctx, this.app, null);
  }
}

export class MenuScreen implements Screen {
  readonly showCamera = true;
  private root: HTMLElement | null = null;
  private level = 0;
  private rageFace: RageFace | null = null;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(private app: AppCtx, private actions: { toggleSettings(): void }) {}

  enter(): void {
    this.showMain();
  }

  private clearKeyHandler(): void {
    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler);
      this.keyHandler = null;
    }
  }

  private setPanel(node: HTMLElement): void {
    this.root?.remove();
    this.root = node;
    this.app.ui.appendChild(node);
  }

  private makeHeader(): HTMLElement {
    const bar = el('div', 'menu-bar');
    const logo = el(
      'div',
      'comic-logo compact',
      `<div class="logo-badge">${ICONS.brandTarget(24)}</div><h1 class="brand-title">SHOOTR</h1>`,
    );
    const right = el('div', 'menu-bar-right');
    const pill = el(
      'span',
      `mode-pill${this.app.tracker ? ' cam' : ''}`,
      `${this.app.tracker ? ICONS.camera(14) : ICONS.mouse(14)}<span>${this.app.tracker ? 'Camera' : 'Mouse'}</span>`,
    );
    const gear = iconButton(ICONS.sliders(17), '', () => this.actions.toggleSettings(), 'icon-only', 'Settings (S)');
    right.append(pill, gear);
    bar.append(logo, right);
    return bar;
  }

  private showMain(): void {
    this.clearKeyHandler();
    this.rageFace = null;
    const p = el('div', 'panel center menu');
    const bar = this.makeHeader();

    const makeCard = (
      title: string,
      onClick: () => void,
      iconHtml: string,
      colorCls: string,
      extraCls = '',
    ): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `mode-card${extraCls ? ` ${extraCls}` : ''}`;
      b.innerHTML = `
        <div class="mode-thumb ${colorCls}">${iconHtml}</div>
        <div class="mode-meta"><div class="mode-title">${title}</div></div>`;
      b.addEventListener('click', onClick);
      return b;
    };

    const cards = el('div', 'mode-cards');
    cards.append(
      makeCard('Start Game', () => this.showRagePicker(), ICONS.play(20), 'red', 'featured span-full'),
      makeCard('Precision', () => this.app.go('precision'), ICONS.precision(22), 'blue'),
      makeCard('1v1 Duel', () => this.app.go('duel'), ICONS.duel(22), 'purple'),
    );

    p.append(bar, cards);

    if (this.app.tracker) {
      const utils = el('div', 'menu-utils');
      utils.append(
        iconButton(ICONS.calibrate(15), 'Aim cal', () => this.app.go('aimcal'), 'util'),
        iconButton(ICONS.zap(15), 'Flick cal', () => this.app.go('firecal'), 'util'),
        iconButton(ICONS.help(15), 'Controls', () => this.app.go('tutorial'), 'util'),
      );
      p.append(utils);
    }

    this.setPanel(p);
  }

  private showRagePicker(): void {
    this.clearKeyHandler();
    const p = el('div', 'panel center menu');
    const bar = this.makeHeader();

    const levels = [
      { label: 'Not really, I just want to shoot', launch: () => this.app.go('practice', 'chill') },
      { label: 'He dey vex me', launch: () => this.app.go('practice', 'vexed') },
      { label: 'That guy needs to go!!', launch: () => this.app.go('tommy') },
    ];

    const prompt = el('div', 'rage-prompt', 'How much did he piss you off?');
    const face = new RageFace(this.level);
    this.rageFace = face;
    const stage = el('div', 'rage-stage');
    stage.appendChild(face.el);

    const dialRow = el('div', 'dial-row');
    const prevBtn = iconButton(ICONS.chevronLeft(20), '', () => step(-1), 'dial-arrow', 'Previous');
    const nextBtn = iconButton(ICONS.chevronRight(20), '', () => step(1), 'dial-arrow', 'Next');

    const dialWindow = el('div', 'dial-window');
    const dialReel = el(
      'div',
      'dial-reel',
      '<span class="dial-num">1</span><span class="dial-num">2</span><span class="dial-num lv-2">3</span>',
    );
    dialWindow.appendChild(dialReel);
    dialRow.append(prevBtn, dialWindow, nextBtn);

    const dots = el('div', 'dial-dots');
    const dotEls = [0, 1, 2].map(() => {
      const d = el('span', 'dial-dot');
      dots.appendChild(d);
      return d;
    });

    const labelEl = el('div', 'rage-label');

    const renderDial = (dir = 0) => {
      dialReel.style.transform = `translateX(-${this.level * 100}%)`;
      prevBtn.disabled = this.level === 0;
      nextBtn.disabled = this.level === levels.length - 1;
      dotEls.forEach((d, i) => d.classList.toggle('active', i === this.level));
      labelEl.textContent = levels[this.level].label;
      face.setTarget(this.level, dir);
    };

    const step = (delta: number) => {
      const next = Math.max(0, Math.min(levels.length - 1, this.level + delta));
      if (next === this.level) return;
      this.level = next;
      this.app.sfx.tick();
      renderDial(delta);
    };

    renderDial(0);

    this.keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        step(1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        levels[this.level].launch();
      }
    };
    window.addEventListener('keydown', this.keyHandler);

    const actions = el('div', 'rage-actions');
    actions.append(
      iconButton('', 'Back', () => this.showMain()),
      iconButton(ICONS.play(15), 'Go', () => levels[this.level].launch(), 'primary'),
    );

    p.append(bar, prompt, stage, dialRow, dots, labelEl, actions);
    this.setPanel(p);
  }

  exit(): void {
    this.clearKeyHandler();
    this.rageFace = null;
    this.root?.remove();
  }
  update(dt: number, now: number): void {
    this.rageFace?.update(dt, now);
  }
  render(ctx: CanvasRenderingContext2D): void {
    drawSkeletons(ctx, this.app);
    drawPointers(ctx, this.app, null);
  }
  status(): string {
    return '';
  }
}
