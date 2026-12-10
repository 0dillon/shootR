import { describe, expect, it } from 'vitest';
import { testConfig, type Config } from '../src/config';
import { AimMapper } from '../src/aim/calibration';
import { GesturePipeline, type GestureEvent } from '../src/gestures/pipeline';
import { buildHand, flickProfile, frame, gunHand, makeRng, POSES, type SynthHand } from '../src/debug/synthetic';
import type { FrameInput } from '../src/tracking/types';

function makePipeline(patch: Partial<Config> = {}) {
  return new GesturePipeline(testConfig(patch), new AimMapper());
}

/** Generate frames at `fps` from t0 for `durMs`, using spec(tMs). */
function* frames(fps: number, durMs: number, spec: (t: number) => SynthHand | SynthHand[] | null, seed = 1, t0 = 0): Generator<FrameInput> {
  const rng = makeRng(seed);
  const dt = 1000 / fps;
  for (let t = t0; t < t0 + durMs; t += dt) {
    const s = spec(t);
    const list = s === null ? [] : Array.isArray(s) ? s : [s];
    yield { t, hands: list.map((h) => buildHand(h, rng)) };
  }
}

function run(p: GesturePipeline, src: Iterable<FrameInput>, onFrame?: (f: FrameInput) => void): GestureEvent[] {
  const ev: GestureEvent[] = [];
  for (const f of src) {
    const out = p.process(f);
    ev.push(...out.events.map((e) => ({ ...e })));
    onFrame?.(f);
  }
  return ev;
}

const fires = (ev: GestureEvent[]) => ev.filter((e) => e.type === 'fire');

describe('steady hand', () => {
  for (const fps of [30, 60]) {
    for (const noise of [0, 0.0015, 0.0025]) {
      it(`10 s steady hand @${fps}fps noise=${noise * 1000}mm -> zero shots`, () => {
        const p = makePipeline();
        const ev = run(p, frames(fps, 10_000, () => gunHand({ pitch: 5, noise }), 7));
        expect(fires(ev)).toHaveLength(0);
      });
    }
  }

  it('sanity: an over-sensitive config does false-fire on the same noise (test is not vacuous)', () => {
    const p = makePipeline({ flickVelDegS: 40, flickMinAngleDeg: 2, refractoryMs: 100 });
    const ev = run(p, frames(60, 10_000, () => gunHand({ pitch: 5, noise: 0.0025 }), 7));
    expect(fires(ev).length).toBeGreaterThan(0);
  });

  it('slow deliberate aim sweeps do not fire', () => {
    const p = makePipeline();
    // Sweep pitch -15..+20 deg and yaw over ~1 s periods (aiming around the screen).
    const ev = run(p, frames(60, 10_000, (t) => gunHand({
      pitch: 2.5 + 17.5 * Math.sin(t / 700), yaw: 20 * Math.sin(t / 900), noise: 0.0015,
    }), 3));
    expect(fires(ev)).toHaveLength(0);
  });

  it('steady aim crosshair jitter with 2.5mm landmark noise stays low (< 10 px RMS at 1080p)', () => {
    const p = makePipeline();
    const xs: number[] = [];
    const ys: number[] = [];
    let i = 0;
    for (const f of frames(30, 5000, () => gunHand({ pitch: 5, noise: 0.0025 }), 7)) {
      const out = p.process(f);
      if (i++ > 30) {
        xs.push(out.hands[0].aim.x * 1920);
        ys.push(out.hands[0].aim.y * 1080);
      }
    }
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    const rms = Math.sqrt(xs.reduce((a, x, k) => a + (x - mx) ** 2 + (ys[k] - my) ** 2, 0) / xs.length);
    expect(rms).toBeLessThan(10);
  });
});

describe('flick fire', () => {
  it('one flick -> exactly one shot, aimed from before the flick', () => {
    const p = makePipeline();
    const flickAt = 1500;
    let steadyAimY = 0;
    let peakAimY = 1;
    const ev: GestureEvent[] = [];
    for (const f of frames(30, 3000, (t) => gunHand({ pitch: flickProfile(t - flickAt) }))) {
      const out = p.process(f);
      ev.push(...out.events.map((e) => ({ ...e })));
      if (f.t < flickAt && f.t > flickAt - 100) steadyAimY = out.hands[0].aim.y;
      if (f.t > flickAt + 90 && f.t < flickAt + 170) peakAimY = Math.min(peakAimY, out.hands[0].aim.y);
    }
    const f = fires(ev);
    expect(f).toHaveLength(1);
    expect(f[0].t).toBeGreaterThanOrEqual(flickAt);
    expect(f[0].t).toBeLessThan(flickAt + 150);
    // Shot uses pre-flick aim, not the recoil-raised aim.
    expect(Math.abs(f[0].y - steadyAimY)).toBeLessThan(0.02);
    expect(steadyAimY - peakAimY).toBeGreaterThan(0.1);
  });

  for (const fps of [15, 30, 60]) {
    it(`20 deliberate flicks @${fps}fps with noise -> 20 shots, no doubles`, () => {
      const p = makePipeline();
      const period = 900;
      const ev = run(p, frames(fps, 800 + 20 * period, (t) => {
        const k = Math.floor((t - 800) / period);
        const dt = t - 800 - k * period;
        // Vary amplitude/speed per flick like a human would.
        const amp = 28 + (k % 5) * 3;
        const rise = 80 + (k % 3) * 25;
        return gunHand({ pitch: 3 + (k >= 0 ? flickProfile(dt, amp, rise) : 0), noise: 0.0015 });
      }, 11));
      const f = fires(ev);
      expect(f).toHaveLength(20);
      for (let i = 1; i < f.length; i++) expect(f[i].t - f[i - 1].t).toBeGreaterThan(period * 0.7);
    });
  }

  it('brisk rapid flicks @15fps (420ms spacing) do not drop due to refractory lock', () => {
    const p = makePipeline();
    const period = 420;
    const ev = run(p, frames(15, 800 + 10 * period, (t) => {
      const k = Math.floor((t - 800) / period);
      const dt = t - 800 - k * period;
      return gunHand({ pitch: 3 + (k >= 0 ? flickProfile(dt, 30, 85) : 0), noise: 0.0015 });
    }, 19));
    const f = fires(ev);
    expect(f).toHaveLength(10);
  });

  for (const pose of ['gun', 'gun1', 'open', 'fist'] as const) {
    it(`a hand flick fires with any finger pose (${pose})`, () => {
      const p = makePipeline();
      const ev = run(p, frames(30, 3000, (t) => ({ ...gunHand({ pitch: flickProfile(t - 1500), noise: 0.0015 }), fingers: POSES[pose](), thumb: pose === 'fist' ? 'tucked' : 'up' }), 4));
      expect(fires(ev)).toHaveLength(1);
    });
  }

  it('changing finger pose mid-flick does not matter', () => {
    const p = makePipeline();
    const ev = run(p, frames(30, 3000, (t) => {
      const h = gunHand({ pitch: flickProfile(t - 1500) });
      if (t >= 1530 && t < 1570) h.fingers = POSES.open();
      return h;
    }));
    expect(fires(ev)).toHaveLength(1);
  });

  const indexOnlyFlick = (t: number, flickAt: number): SynthHand => {
    const h = gunHand({ pitch: 10 });
    const ang = flickProfile(t - flickAt, 32, 95);
    h.fingers = [{ mcp: -ang, pip: 4, dip: 3 }, POSES.gun()[1], POSES.gun()[2], POSES.gun()[3]];
    return h;
  };

  it('an index-only flick (palm steady) does not fire by default', () => {
    const ev = run(makePipeline(), frames(30, 3000, (t) => indexOnlyFlick(t, 1500)));
    expect(fires(ev)).toHaveLength(0);
  });

  it('with fingerFlick on, an index-only flick (palm steady) fires once', () => {
    const p = makePipeline({ fingerFlick: true });
    const flickAt = 1500;
    const ev = run(p, frames(30, 3000, (t) => {
      const h = gunHand({ pitch: 10 });
      const ang = flickProfile(t - flickAt, 32, 95);
      h.fingers = [{ mcp: -ang, pip: 4, dip: 3 }, POSES.gun()[1], POSES.gun()[2], POSES.gun()[3]];
      return h;
    }));
    expect(fires(ev)).toHaveLength(1);
  });

  it('a drop in tracking resets buffers (no fire from stale history)', () => {
    const p = makePipeline();
    const ev = run(p, frames(30, 3000, (t) => {
      if (t > 1000 && t < 1400) return null; // 400 ms dropout
      // reappear already raised by 30 deg: must not count as a flick
      return gunHand({ pitch: t >= 1400 ? 30 : 0 });
    }));
    expect(fires(ev)).toHaveLength(0);
  });

  it('a short, snappy flick from an angled hand (35° base, 60 ms rise) still fires', () => {
    const p = makePipeline();
    const ev = run(p, frames(30, 3000, (t) => gunHand({ pitch: 35 + flickProfile(t - 1500, 24, 60, 40, 180), noise: 0.001 }), 19));
    expect(fires(ev)).toHaveLength(1);
  });

  it('a modest flick held at the top with jitter fires only once (no double shots)', () => {
    const p = makePipeline();
    const ev = run(p, frames(30, 3000, (t) => gunHand({ pitch: flickProfile(t - 1000, 18, 70, 500, 200), noise: 0.002 }), 51));
    expect(fires(ev)).toHaveLength(1);
  });

  it('small wrist tilt adjustments while aiming (< 11 deg) do not fire prematurely', () => {
    const p = makePipeline();
    const ev = run(p, frames(30, 3000, (t) => gunHand({ pitch: flickProfile(t - 1000, 10, 90, 100, 200), noise: 0.0015 }), 52));
    expect(fires(ev)).toHaveLength(0);
  });

  it('fast wrist translation during single-hand tracking preserves hand identity and fires', () => {
    const p = makePipeline();
    const ev = run(p, frames(30, 2500, (t) => {
      const jump = t >= 1200 ? 0.35 : 0;
      return gunHand({ imgX: 0.3 + jump, pitch: flickProfile(t - 1250) });
    }));
    const f = fires(ev);
    expect(f).toHaveLength(1);
    expect(f[0].handId).toBe(1);
  });

  it('a relaxed thumb near an extended index (between pinchEnter and pinchExit) does not block firing', () => {
    const p = makePipeline();
    const ev: GestureEvent[] = [];
    for (let t = 0; t < 3000; t += 1000 / 30) {
      const h = buildHand(gunHand({ pitch: flickProfile(t - 1500) }));
      // Place thumb tip ~0.60 * palmWidth from index tip (between pinchEnter=0.5 and pinchExit=0.72)
      const pw = Math.hypot(h.world[5 * 3] - h.world[17 * 3], h.world[5 * 3 + 1] - h.world[17 * 3 + 1], h.world[5 * 3 + 2] - h.world[17 * 3 + 2]);
      h.world[4 * 3] = h.world[8 * 3] + pw * 0.6;
      h.world[4 * 3 + 1] = h.world[8 * 3 + 1];
      h.world[4 * 3 + 2] = h.world[8 * 3 + 2];
      h.image[4 * 3] = h.image[8 * 3] + 0.08;
      h.image[4 * 3 + 1] = h.image[8 * 3 + 1];
      ev.push(...p.process(frame(t, h)).events.map((e) => ({ ...e })));
    }
    expect(fires(ev)).toHaveLength(1);
  });

  it('with thumbTrigger on, a sharp thumb drop fires once without false-firing when steady', () => {
    const p = makePipeline({ thumbTrigger: true });
    const steady = run(p, frames(30, 4000, () => gunHand({ pitch: 5, noise: 0.001 }), 23));
    expect(fires(steady)).toHaveLength(0);
    p.reset();
    const ev: GestureEvent[] = [];
    for (const f of frames(30, 2500, () => gunHand({ pitch: 5 }))) {
      const h = f.hands[0];
      // Drop thumb tip toward index PIP at t = 1200..1350
      const dt = f.t - 1200;
      if (dt >= 0 && dt < 220) {
        const k = dt < 80 ? dt / 80 : Math.max(0, 1 - (dt - 80) / 140);
        h.image[4 * 3] = h.image[4 * 3] * (1 - k) + h.image[6 * 3] * k;
        h.image[4 * 3 + 1] = h.image[4 * 3 + 1] * (1 - k) + h.image[6 * 3 + 1] * k;
      }
      ev.push(...p.process(f).events.map((e) => ({ ...e })));
    }
    expect(fires(ev).some((e) => e.source === 'thumb')).toBe(true);
  });
});

describe('hand held upright', () => {
  for (const base of [60, 75, 90]) {
    it(`10 s steady upright at ${base}° with noise -> zero shots`, () => {
      const p = makePipeline();
      const ev = run(p, frames(60, 10_000, () => gunHand({ pitch: base, noise: 0.0015 }), 21));
      expect(fires(ev)).toHaveLength(0);
    });
  }
});

describe('2D signals (robust to MediaPipe depth errors)', () => {
  /** Frames with extra depth-only noise on the world landmarks (MediaPipe's z is its weakest estimate). */
  function* depthNoisy(src: Iterable<FrameInput>, sigmaZ: number, seed: number): Generator<FrameInput> {
    const rng = makeRng(seed);
    for (const f of src) {
      for (const h of f.hands) for (let i = 2; i < h.world.length; i += 3) h.world[i] += rng() * sigmaZ;
      yield f;
    }
  }

  it('moving the whole hand up fast (aiming, not flicking) does not fire', () => {
    const p = makePipeline();
    // Sweep the hand up and down the image (0.35 of the frame height in 250 ms), palm angle unchanged.
    const ev = run(p, frames(30, 8000, (t) => gunHand({ imgY: 0.6 + 0.175 * Math.sin(t / 160), imgX: 0.5 + 0.2 * Math.sin(t / 400), noise: 0.0015 }), 12));
    expect(fires(ev)).toHaveLength(0);
  });

  it('heavy depth noise (8 mm on z) neither fires a steady hand nor blocks flicks', () => {
    const steady = run(makePipeline(), depthNoisy(frames(30, 10_000, () => gunHand({ pitch: 5, noise: 0.0015 }), 13), 0.008, 14));
    expect(fires(steady)).toHaveLength(0);
    const period = 900;
    const ev = run(makePipeline(), depthNoisy(frames(30, 800 + 10 * period, (t) => {
      const k = Math.floor((t - 800) / period);
      return gunHand({ pitch: 3 + (k >= 0 ? flickProfile(t - 800 - k * period) : 0), noise: 0.0015 });
    }, 15), 0.008, 16));
    expect(fires(ev)).toHaveLength(10);
  });

  it('aim follows the hand position in the image', () => {
    const p = makePipeline();
    const xs: number[] = [];
    const ys: number[] = [];
    for (const [ix, iy] of [[0.3, 0.5], [0.5, 0.5], [0.7, 0.5], [0.5, 0.35], [0.5, 0.65]]) {
      p.reset();
      let out = p.process(frame(0, gunHand({ imgX: ix, imgY: iy })));
      for (let t = 33; t < 400; t += 33) out = p.process(frame(t, gunHand({ imgX: ix, imgY: iy })));
      xs.push(out.hands[0].aim.x);
      ys.push(out.hands[0].aim.y);
    }
    // Mirrored view: hand further right in the camera image = further left on screen.
    expect(xs[0]).toBeGreaterThan(xs[1] + 0.2);
    expect(xs[1]).toBeGreaterThan(xs[2] + 0.2);
    expect(ys[4]).toBeGreaterThan(ys[3] + 0.2);
  });

  it('aiming quickly to a new position and immediately flicking fires at the new position', () => {
    const p = makePipeline();
    const ev = run(p, frames(60, 2200, (t) => {
      // Sweep hand from left (imgX=0.65 -> screen left) to right (imgX=0.35 -> screen right) over t=900..1150, then flick at t=1180
      const k = Math.max(0, Math.min(1, (t - 900) / 250));
      return gunHand({
        imgX: 0.65 - 0.3 * k,
        imgY: 0.65 - 0.2 * k,
        pitch: flickProfile(t - 1180),
      });
    }));
    const f = fires(ev);
    expect(f).toHaveLength(1);
    expect(f[0].x).toBeGreaterThan(0.58);
    expect(f[0].y).toBeLessThan(0.5);
  });

  it('crosshair stays strictly inside screen bounds even at extreme frame edges', () => {
    const p = makePipeline();
    for (const [ix, iy] of [[0.01, 0.01], [0.99, 0.99], [0.01, 0.99], [0.99, 0.01]]) {
      p.reset();
      const out = p.process(frame(0, gunHand({ imgX: ix, imgY: iy })));
      expect(out.hands[0].aim.x).toBeGreaterThanOrEqual(0.015);
      expect(out.hands[0].aim.x).toBeLessThanOrEqual(0.985);
      expect(out.hands[0].aim.y).toBeGreaterThanOrEqual(0.015);
      expect(out.hands[0].aim.y).toBeLessThanOrEqual(0.985);
    }
  });

  it('brief 3-frame MediaPipe dropouts keep the crosshair visible without vanishing', () => {
    const p = makePipeline();
    let droppedFrames = 0;
    for (let k = 0; k < 20; k++) {
      const t = k * 33;
      const missing = k >= 10 && k <= 12; // ~100 ms dropout
      const out = p.process(missing ? { t, hands: [] } : frame(t, gunHand()));
      if (missing) {
        expect(out.hands).toHaveLength(1);
        droppedFrames++;
      }
    }
    expect(droppedFrames).toBe(3);
  });
});

describe('reported on a real webcam: misfires and pinch failing', () => {
  /** MediaPipe under-estimates depth along the camera axis: squash world z. */
  function* squashDepth(src: Iterable<FrameInput>, k: number, extraZNoise = 0, seed = 1): Generator<FrameInput> {
    const rng = makeRng(seed);
    for (const f of src) {
      for (const h of f.hands) for (let i = 2; i < h.world.length; i += 3) h.world[i] = h.world[i] * k + (extraZNoise ? rng() * extraZNoise : 0);
      yield f;
    }
  }
  const pinchHand = (over: Partial<SynthHand> = {}): SynthHand => ({ ...gunHand(), fingers: POSES.pinch(), thumb: 'pinch', ...over });
  const openHand = (over: Partial<SynthHand> = {}): SynthHand => ({ ...gunHand(), fingers: POSES.open(), ...over });

  for (const k of [1, 0.6, 0.4]) {
    it(`pinch pointed at the camera registers with depth squashed x${k}`, () => {
      const p = makePipeline();
      const ev = run(p, squashDepth(frames(30, 1500, (t) => (t >= 300 && t < 1000 ? pinchHand({ noise: 0.0015 }) : openHand({ noise: 0.0015 })), 31), k));
      expect(ev.filter((e) => e.type === 'pinchHold')).toHaveLength(1);
    });
  }

  it('pinching and letting go repeatedly never fires', () => {
    const p = makePipeline();
    // 0.7 s pinch, 0.7 s open: the index bends and straightens each time (its tip rises on release).
    const ev = run(p, squashDepth(frames(30, 10_000, (t) => (Math.floor(t / 700) % 2 ? pinchHand({ noise: 0.0015 }) : openHand({ noise: 0.0015 })), 32), 0.6));
    expect(fires(ev)).toHaveLength(0);
  });

  it('relaxing and re-straightening the index (no hand flick) never fires', () => {
    const p = makePipeline();
    const relaxed = { mcp: 20, pip: 35, dip: 20 };
    const ev = run(p, frames(30, 10_000, (t) => {
      const f = POSES.gun();
      if (Math.floor(t / 600) % 2) f[0] = relaxed;
      return { ...gunHand({ noise: 0.0015 }), fingers: f };
    }, 33));
    expect(fires(ev)).toHaveLength(0);
  });

  for (const pitch of [25, 35, 45]) {
    it(`hand tipped up ${pitch}° with squashed, noisy depth (looks "upright" in 3D) does not fire`, () => {
      const p = makePipeline();
      const ev = run(p, squashDepth(frames(30, 10_000, () => gunHand({ pitch, noise: 0.0015 }), 34), 0.4, 0.006, 35));
      expect(fires(ev)).toHaveLength(0);
    });
  }
});

describe('finger pose is ignored', () => {
  it('switching between gun, open hand and fist without moving the hand never fires', () => {
    const p = makePipeline();
    const seq = [POSES.gun, POSES.open, POSES.fist, POSES.gun1] as const;
    const ev = run(p, frames(30, 6000, (t) => ({ ...gunHand({ pitch: 5, noise: 0.0015 }), fingers: seq[Math.floor(t / 250) % seq.length]() }), 8));
    expect(fires(ev)).toHaveLength(0);
  });

  it('a pinching hand does not fire', () => {
    const p = makePipeline();
    const ev = run(p, frames(30, 3000, (t) => ({ ...gunHand({ pitch: flickProfile(t - 1500) }), fingers: POSES.pinch(), thumb: 'pinch' })));
    expect(fires(ev)).toHaveLength(0);
  });
});

describe('pinch reload', () => {
  const pinchHand = (over: Partial<SynthHand> = {}): SynthHand => ({ ...gunHand(), fingers: POSES.pinch(), thumb: 'pinch', ...over });
  const openHand = (): SynthHand => ({ ...gunHand(), fingers: POSES.open() });

  it('pinch-and-hold -> exactly one grab (pinchHold)', () => {
    const p = makePipeline();
    const ev = run(p, frames(30, 1500, (t) => (t >= 300 && t < 900 ? pinchHand({ noise: 0.001 }) : openHand()), 9));
    expect(ev.filter((e) => e.type === 'pinchStart')).toHaveLength(1);
    expect(ev.filter((e) => e.type === 'pinchHold')).toHaveLength(1);
    expect(ev.filter((e) => e.type === 'pinchEnd')).toHaveLength(1);
    const hold = ev.find((e) => e.type === 'pinchHold')!;
    expect(hold.t - 300).toBeGreaterThanOrEqual(150);
  });

  it('a too-short pinch does not grab', () => {
    const p = makePipeline();
    const ev = run(p, frames(30, 1000, (t) => (t >= 300 && t < 400 ? pinchHand() : openHand())));
    expect(ev.filter((e) => e.type === 'pinchHold')).toHaveLength(0);
  });

  it('grabs at the crosshair: the pinch event position is the hand aim', () => {
    const p = makePipeline();
    let aim = { x: 0, y: 0 };
    const ev = run(p, frames(30, 1500, (t) => (t >= 300 && t < 900 ? pinchHand() : openHand())));
    for (const f of frames(30, 300, () => openHand())) aim = { ...makePipeline().process(f).hands[0].aim };
    const hold = ev.find((e) => e.type === 'pinchHold')!;
    expect(Math.abs(hold.x - aim.x)).toBeLessThan(0.01);
    expect(Math.abs(hold.y - aim.y)).toBeLessThan(0.01);
  });

  it('a thumb resting away from the index (relaxed or fist) is not a pinch', () => {
    const p = makePipeline();
    const ev = run(p, frames(30, 2000, (t) => ({ ...gunHand(), fingers: Math.floor(t / 500) % 2 ? POSES.fist() : POSES.open(), thumb: 'tucked' })));
    expect(ev.filter((e) => e.type.startsWith('pinch'))).toHaveLength(0);
  });

  for (let trial = 0; trial < 20; trial++) {
    it(`deliberate pinch attempt #${trial + 1} with noise grabs`, () => {
      const p = makePipeline();
      const ev = run(p, frames(30, 1200, (t) => (t >= 300 && t < 800 ? pinchHand({ noise: 0.002 }) : openHand()), 100 + trial));
      expect(ev.filter((e) => e.type === 'pinchHold')).toHaveLength(1);
    });
  }
});

describe('hand identity', () => {
  it('two hands keep their ids even when detection order swaps', () => {
    const p = makePipeline();
    const left = (): SynthHand => ({ ...gunHand({ imgX: 0.25, handed: 'Left' }) });
    const right = (): SynthHand => ({ ...gunHand({ imgX: 0.75, handed: 'Right' }), fingers: POSES.pinch(), thumb: 'pinch' });
    const idAt = new Map<string, number>();
    let consistent = true;
    for (let k = 0; k < 60; k++) {
      const l = buildHand(left());
      const r = buildHand(right());
      const out = p.process(frame(k * 33, ...(k % 2 ? [l, r] : [r, l])));
      for (const h of out.hands) {
        const key = h.image[0] < 0.5 ? 'L' : 'R';
        if (!idAt.has(key)) idAt.set(key, h.id);
        if (idAt.get(key) !== h.id) consistent = false;
      }
      if (k > 5) {
        const lh = out.hands.find((h) => h.image[0] < 0.5)!;
        const rh = out.hands.find((h) => h.image[0] >= 0.5)!;
        expect(lh.gun).toBe(true);
        expect(rh.gun).toBe(false);
      }
    }
    expect(consistent).toBe(true);
    expect(idAt.get('L')).not.toBe(idAt.get('R'));
  });
});
