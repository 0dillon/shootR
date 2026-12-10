import { describe, expect, it } from 'vitest';
import { classifyHit, screenToVideoUV, videoUVToScreen, zonesFromFace } from '../src/game/hitzones';
import { AmmoSystem, MAG_SIZE } from '../src/game/ammo';
import { BULLET_TRAVEL_MS, COUNTDOWN_MS, DuelController, ROUND_END_PAUSE_MS } from '../src/game/duel';
import { LoopbackTransport } from '../src/net/loopback';
import { isValidRoomCode, makeRoomCode } from '../src/net/types';
import { parseRecording, RollingRecorder } from '../src/debug/recorder';
import { buildHand, flickProfile, gunHand } from '../src/debug/synthetic';
import { GesturePipeline } from '../src/gestures/pipeline';
import { AimMapper } from '../src/aim/calibration';
import { testConfig } from '../src/config';
import type { FaceBox } from '../src/tracking/types';

describe('object-fit: cover mapping', () => {
  const el = { x: 0, y: 0, w: 1920, h: 1080 };
  it('round-trips for a 4:3 video cropped into 16:9', () => {
    const uv = screenToVideoUV(960, 540, el, 640, 480, false)!;
    expect(uv.u).toBeCloseTo(0.5);
    expect(uv.v).toBeCloseTo(0.5);
    // 4:3 scaled to width 1920 -> height 1440, 180px cropped top & bottom.
    const top = screenToVideoUV(960, 0, el, 640, 480, false)!;
    expect(top.v).toBeCloseTo(180 / 1440);
    const back = videoUVToScreen(top.u, top.v, el, 640, 480, false);
    expect(back.y).toBeCloseTo(0);
  });
  it('mirroring flips u', () => {
    const a = screenToVideoUV(100, 540, el, 1280, 720, false)!;
    const b = screenToVideoUV(100, 540, el, 1280, 720, true)!;
    expect(a.u + b.u).toBeCloseTo(1);
  });
  it('outside the element is null', () => {
    expect(screenToVideoUV(-5, 10, el, 1280, 720, false)).toBeNull();
  });
});

describe('hit zones', () => {
  const face: FaceBox = { x: 0.45, y: 0.2, w: 0.1, h: 0.15, score: 0.9 };
  it('head, body, miss', () => {
    expect(classifyHit(0.5, 0.27, face, 0)).toBe('head');
    const z = zonesFromFace(face);
    expect(classifyHit(0.5, z.body.y + 0.05, face, 0)).toBe('body');
    expect(classifyHit(0.05, 0.05, face, 0)).toBe('miss');
  });
  it('face hidden > 1.5 s -> every shot is a body hit', () => {
    expect(classifyHit(0.05, 0.05, null, 2000)).toBe('body');
    expect(classifyHit(0.05, 0.05, face, 1600)).toBe('body');
  });
});

describe('ammo pickups', () => {
  it('pinch held over a pickup for holdMs grabs exactly once per pinch', () => {
    const a = new AmmoSystem();
    for (let i = 0; i < MAG_SIZE; i++) a.tryFire();
    expect(a.tryFire()).toBe(false);
    a.update(0.016, 0, 1920, 1080);
    expect(a.pickups.length).toBe(1);
    const p = a.pickups[0];
    a.updatePinches([{ handId: 1, x: p.x, y: p.y, active: true }], 0, 150);
    a.updatePinches([{ handId: 1, x: p.x, y: p.y, active: true }], 100, 150);
    expect(a.ammo).toBe(0);
    a.updatePinches([{ handId: 1, x: p.x, y: p.y, active: true }], 160, 150);
    expect(a.ammo).toBe(MAG_SIZE);
  });
  it('pinching away from pickups does nothing', () => {
    const a = new AmmoSystem();
    a.tryFire();
    a.update(0.016, 0, 1920, 1080);
    const p = a.pickups[0];
    a.updatePinches([{ handId: 1, x: p.x + 300, y: p.y, active: true }], 0, 150);
    a.updatePinches([{ handId: 1, x: p.x + 300, y: p.y, active: true }], 400, 150);
    expect(a.ammo).toBe(MAG_SIZE - 1);
  });
});

describe('room codes', () => {
  it('are 5 unambiguous characters', () => {
    for (let i = 0; i < 100; i++) {
      const c = makeRoomCode();
      expect(isValidRoomCode(c)).toBe(true);
      expect(c).not.toMatch(/[01IO]/);
    }
  });
});

describe('duel flow over loopback', () => {
  function setup() {
    let now = 0;
    const [hn, gn] = LoopbackTransport.pair();
    const face: FaceBox = { x: 0.45, y: 0.2, w: 0.1, h: 0.15, score: 0.9 };
    const mk = (net: LoopbackTransport, role: 'host' | 'guest') =>
      new DuelController(role, net, { now: () => now, face: () => ({ box: face, missingMs: 0 }) });
    const host = mk(hn, 'host');
    const guest = mk(gn, 'guest');
    const pump = () => {
      for (let i = 0; i < 10; i++) if (hn.flush() + gn.flush() === 0) break;
    };
    const advance = (ms: number) => {
      for (let t = 0; t < ms; t += 10) {
        now += 10;
        host.tick();
        guest.tick();
        pump();
      }
    };
    host.setConnected(true);
    guest.setConnected(true);
    host.ready();
    guest.ready();
    pump();
    return { host, guest, advance, pump };
  }

  it('plays a full best-of-5 match', () => {
    const { host, guest, advance, pump } = setup();
    expect(host.phase).toBe('countdown');
    expect(guest.phase).toBe('countdown');
    advance(COUNTDOWN_MS + 50);
    expect(host.phase).toBe('fighting');
    expect(guest.phase).toBe('fighting');

    // Host headshots guest 3 times (34 * 3 = 102) each round; win 3 rounds.
    for (let round = 1; round <= 3; round++) {
      for (let s = 0; s < 3; s++) {
        expect(host.fire(0.5, 0.27)).toBeGreaterThan(0);
        pump();
        advance(BULLET_TRAVEL_MS + 20);
      }
      expect(host.scores.host).toBe(round);
      if (round < 3) {
        expect(guest.phase).toBe('roundOver');
        advance(ROUND_END_PAUSE_MS + COUNTDOWN_MS + 100);
        expect(guest.phase).toBe('fighting');
        expect(guest.hp).toBe(100);
      }
    }
    expect(host.phase).toBe('matchOver');
    expect(guest.phase).toBe('matchOver');
    expect(guest.scores).toEqual({ host: 3, guest: 0 });
  });

  it('victim applies damage only after bullet travel time (dodging window)', () => {
    const { host, guest, advance, pump } = setup();
    advance(COUNTDOWN_MS + 50);
    host.fire(0.5, 0.27);
    pump();
    advance(100);
    expect(guest.hp).toBe(100);
    advance(BULLET_TRAVEL_MS);
    expect(guest.hp).toBe(66);
    expect(host.oppHp).toBe(66);
    guest.fire(0.9, 0.9); // miss
    pump();
    advance(BULLET_TRAVEL_MS + 20);
    expect(host.hp).toBe(100);
  });

  it('host dying ends the match correctly (no phase overwrite)', () => {
    const { host, guest, advance, pump } = setup();
    advance(COUNTDOWN_MS + 50);
    for (let round = 1; round <= 3; round++) {
      for (let s = 0; s < 3; s++) {
        guest.fire(0.5, 0.27);
        pump();
        advance(BULLET_TRAVEL_MS + 20);
      }
      if (round < 3) advance(ROUND_END_PAUSE_MS + COUNTDOWN_MS + 100);
    }
    expect(host.phase).toBe('matchOver');
    expect(guest.phase).toBe('matchOver');
    expect(host.scores.guest).toBe(3);
  });
});

describe('recorder', () => {
  it('keeps only the last N seconds and round-trips through the gesture pipeline with its events', () => {
    const rec = new RollingRecorder(3000);
    const live = new GesturePipeline(testConfig(), new AimMapper());
    for (let t = 0; t <= 6000; t += 33.3) {
      const f = { t, hands: [buildHand(gunHand({ pitch: flickProfile(t - 4500) }))] };
      rec.push(f, live.process(f).events);
    }
    expect(rec.seconds).toBeGreaterThan(2.9);
    expect(rec.seconds).toBeLessThanOrEqual(3);
    const recording = rec.snapshot('test', { flickVelDegS: 1 });
    expect(recording?.events?.filter((e) => e.type === 'fire')).toHaveLength(1);
    const frames = parseRecording(JSON.stringify(recording));
    expect(frames[0].t).toBeGreaterThan(2900); // last frame is ~5994 ms, so ~3 s back
    const p = new GesturePipeline(testConfig(), new AimMapper());
    let fires = 0;
    for (const f of frames) fires += p.process(f).events.filter((e) => e.type === 'fire').length;
    expect(fires).toBe(1);
  });
});
