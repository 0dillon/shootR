import { describe, expect, it } from 'vitest';
import { OneEuroFilter, OneEuro2D } from '../src/tracking/oneEuro';
import { AimMapper, calibrationTargets, fitCalibration, looErrors, type CalPoint } from '../src/aim/calibration';
import { computeFireThresholds, FlickPeakDetector } from '../src/aim/fireCalibration';
import { buildHand, flickProfile, gunHand, makeRng, POSES } from '../src/debug/synthetic';
import { computeAimFeatures } from '../src/aim/features';

describe('OneEuro', () => {
  const p = { minCutoff: 1, beta: 0.5, dCutoff: 1 };
  it('reduces jitter of a stationary signal', () => {
    const f = new OneEuroFilter();
    const rng = makeRng(1);
    let rawVar = 0;
    let outVar = 0;
    for (let i = 0; i < 600; i++) {
      const raw = 5 + rng() * 0.1;
      const out = f.filter(raw, i * 16.7, p);
      if (i > 60) {
        rawVar += (raw - 5) ** 2;
        outVar += (out - 5) ** 2;
      }
    }
    expect(outVar).toBeLessThan(rawVar * 0.2);
  });
  it('follows fast motion with little lag thanks to beta', () => {
    const slow = new OneEuro2D();
    const fast = new OneEuro2D();
    let lagSlow = 0;
    let lagFast = 0;
    for (let i = 0; i < 60; i++) {
      const x = i * 0.02; // fast ramp
      slow.filter(x, 0, i * 16.7, { minCutoff: 1, beta: 0, dCutoff: 1 });
      fast.filter(x, 0, i * 16.7, { minCutoff: 1, beta: 5, dCutoff: 1 });
      lagSlow = x - slow.x;
      lagFast = x - fast.x;
    }
    expect(lagFast).toBeLessThan(lagSlow * 0.5);
  });
});

describe('palm aim features', () => {
  const POSE_NAMES = ['gun', 'gun1', 'open', 'fist', 'pinch'] as const;

  it('direction matches the hand orientation whatever the finger pose', () => {
    const out = new Float64Array(4);
    for (const [pitch, yaw] of [[0, 0], [25, -10], [-15, 20], [70, 0]]) {
      for (const name of POSE_NAMES) {
        const h = buildHand({ ...gunHand({ pitch, yaw }), fingers: POSES[name](), thumb: name === 'pinch' ? 'pinch' : 'up' });
        computeAimFeatures(h.world, h.image, out);
        // Knuckle centre sits slightly toward the thumb of the wrist->middle axis: allow a couple of degrees.
        expect(Math.abs(out[1] - pitch), `${name} pitch ${pitch}`).toBeLessThan(2);
        expect(Math.abs(out[0] - yaw), `${name} yaw ${yaw}`).toBeLessThan(2);
      }
    }
  });

  it('changing the finger pose does not move the features', () => {
    const ref = new Float64Array(4);
    const out = new Float64Array(4);
    const base = gunHand({ pitch: 10, yaw: 5 });
    const h0 = buildHand(base);
    computeAimFeatures(h0.world, h0.image, ref);
    for (const name of POSE_NAMES) {
      const h = buildHand({ ...base, fingers: POSES[name]() });
      computeAimFeatures(h.world, h.image, out);
      for (let i = 0; i < 4; i++) expect(Math.abs(out[i] - ref[i]), `${name} feature ${i}`).toBeLessThan(0.05);
    }
  });
});

describe('aim calibration', () => {
  // Simulate a user whose aim features relate (near-)linearly to the screen target.
  const synthFeat = (tx: number, ty: number, rng: () => number, n = 0.3): number[] => [
    (tx - 0.5) * 50 + rng() * n, // yaw
    -(ty - 0.5) * 35 + rng() * n, // pitch
    0.5 + (tx - 0.5) * 0.3 + rng() * 0.003, // tipX
    0.6 + (ty - 0.5) * 0.2 + rng() * 0.003, // tipY
  ];

  it('fits 5 points with small leave-one-out error and accurate prediction', () => {
    const rng = makeRng(3);
    const pts: CalPoint[] = calibrationTargets(5).map(([tx, ty]) => ({ tx, ty, feat: synthFeat(tx, ty, rng) }));
    const m = fitCalibration(pts, 1920, 1080);
    expect(m.kind).toBe('separable');
    expect(Math.max(...m.looPx)).toBeLessThan(40);
    const mapper = new AimMapper();
    mapper.model = m;
    const out = { x: 0, y: 0 };
    let err = 0;
    for (let i = 0; i < 50; i++) {
      const tx = 0.15 + 0.7 * ((i * 0.37) % 1);
      const ty = 0.15 + 0.7 * ((i * 0.61) % 1);
      mapper.map(Float64Array.from(synthFeat(tx, ty, rng)), out);
      err += Math.hypot((out.x - tx) * 1920, (out.y - ty) * 1080) / 50;
    }
    expect(err).toBeLessThan(30);
  });

  it('flags the bad point via LOO error when one sample is corrupted', () => {
    const rng = makeRng(4);
    const pts: CalPoint[] = calibrationTargets(9).map(([tx, ty]) => ({ tx, ty, feat: synthFeat(tx, ty, rng) }));
    pts[3].feat[2] += 0.06; // user's hand drifted on point 3
    pts[3].feat[3] += 0.04;
    const loo = looErrors(pts, 1920, 1080);
    const worst = loo.indexOf(Math.max(...loo));
    expect(worst).toBe(3);
  });
});

describe('fire calibration', () => {
  it('threshold is ~60% of the median peak and clears steady noise', () => {
    const det = new FlickPeakDetector();
    // Feed three synthetic flicks through the pitch/vel stream.
    let lastP = 0;
    let lastT = 0;
    for (let t = 0; t < 3000; t += 1000 / 60) {
      const k = Math.floor(t / 1000);
      const p = flickProfile(t - k * 1000 - 200, 30 + k * 5);
      const v = t > 0 ? ((p - lastP) / (t - lastT)) * 1000 : 0;
      det.update(t, p, v);
      lastP = p;
      lastT = t;
    }
    expect(det.peaks).toHaveLength(3);
    const rng = makeRng(2);
    const steady = Array.from({ length: 180 }, () => rng() * 20);
    const r = computeFireThresholds(det.peaks, steady);
    const med = [...det.peaks.map((p) => p.peakVel)].sort((a, b) => a - b)[1];
    expect(r.flickVelDegS).toBeCloseTo(0.6 * med, -1);
    expect(r.flickVelDegS).toBeGreaterThan(r.noiseP99 * 3);
    expect(r.raisedForNoise).toBe(false);
  });
  it('raises the threshold above a noisy floor', () => {
    const peaks = [{ peakVel: 300, riseDeg: 30, t: 0 }, { peakVel: 320, riseDeg: 30, t: 0 }, { peakVel: 310, riseDeg: 30, t: 0 }];
    const r = computeFireThresholds(peaks, Array.from({ length: 100 }, (_, i) => (i === 50 ? 200 : 90)));
    expect(r.flickVelDegS).toBeGreaterThanOrEqual(270);
    expect(r.raisedForNoise).toBe(true);
    expect(r.unreliable).toBe(true);
  });
});
