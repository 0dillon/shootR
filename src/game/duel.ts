// 1v1 duel controller: round flow (host-authoritative), victim-authoritative
// hit detection with bullet travel time, HP, scoring, ping. No DOM access, so
// it can be unit-tested with a fake transport and clock.

import type { NetMessage, NetTransport, Role } from '../net/types';
import type { FaceBox } from '../tracking/types';
import { classifyHit, DAMAGE, type HitZone } from './hitzones';

export const MAX_HP = 100;
export const WINS_NEEDED = 3; // best of 5
export const BULLET_TRAVEL_MS = 300;
export const COUNTDOWN_MS = 3000;
export const ROUND_END_PAUSE_MS = 2500;

export type DuelPhase = 'lobby' | 'countdown' | 'fighting' | 'roundOver' | 'matchOver' | 'paused';

export interface DuelHooks {
  now(): number;
  /** Own face box (normalized, unmirrored) and ms since it was last seen. */
  face(): { box: FaceBox | null; missingMs: number };
  onShotResult?(shotId: number, zone: HitZone, damage: number): void;
  onDamaged?(zone: HitZone, damage: number, u: number, v: number): void;
  onIncomingShot?(u: number, v: number): void;
  onPhase?(phase: DuelPhase): void;
  onRound?(winner: Role, scores: Scores): void;
  onMatch?(winner: Role, scores: Scores): void;
}

export interface Scores {
  host: number;
  guest: number;
}

interface PendingHit {
  due: number;
  shotId: number;
  u: number;
  v: number;
}

export class DuelController {
  phase: DuelPhase = 'lobby';
  hp = MAX_HP;
  oppHp = MAX_HP;
  scores: Scores = { host: 0, guest: 0 };
  round = 0;
  rtt = 0;
  countdownEnd = 0;
  /** Opponent's aim on *my* video (normalized, unmirrored), or null. */
  oppAim: { u: number; v: number } | null = null;
  oppFaceMissing = false;
  connected = false;
  private remoteReady = false;
  private localReady = false;
  private pending: PendingHit[] = [];
  private nextShotId = 1;
  private lastPing = 0;
  private lastAimSent = 0;
  private deadRounds = new Set<number>();
  private roundEndAt = 0;
  private pendingNextRound = false;

  constructor(readonly role: Role, readonly net: NetTransport, readonly hooks: DuelHooks) {
    net.onMessage((m) => this.handle(m));
  }

  get opponent(): Role {
    return this.role === 'host' ? 'guest' : 'host';
  }

  private setPhase(p: DuelPhase): void {
    if (this.phase === p) return;
    this.phase = p;
    this.hooks.onPhase?.(p);
  }

  setConnected(c: boolean): void {
    this.connected = c;
    if (!c) {
      this.remoteReady = false;
      if (this.phase !== 'lobby' && this.phase !== 'matchOver') this.setPhase('paused');
    } else {
      this.net.send({ type: 'hello', version: 1 });
      if (this.localReady) this.net.send({ type: 'ready' });
    }
  }

  /** Local player is ready (calibrated, in the duel screen). */
  ready(): void {
    this.localReady = true;
    this.net.send({ type: 'ready' });
    this.maybeStart();
  }

  rematch(): void {
    this.scores = { host: 0, guest: 0 };
    this.round = 0;
    this.deadRounds.clear();
    this.net.send({ type: 'rematch' });
    if (this.role === 'host') this.startRound(1);
  }

  private maybeStart(): void {
    if (this.role !== 'host' || !this.localReady || !this.remoteReady || !this.connected) return;
    if (this.phase === 'lobby') this.startRound(1);
    else if (this.phase === 'paused') this.startRound(Math.max(1, this.round)); // restart the interrupted round
  }

  private startRound(round: number): void {
    this.net.send({ type: 'roundStart', round, startInMs: COUNTDOWN_MS, scores: this.scores });
    this.beginCountdown(round, COUNTDOWN_MS);
  }

  private beginCountdown(round: number, ms: number): void {
    this.round = round;
    this.hp = MAX_HP;
    this.oppHp = MAX_HP;
    this.pending.length = 0;
    this.countdownEnd = this.hooks.now() + ms;
    this.pendingNextRound = false;
    this.setPhase('countdown');
  }

  /** Fire at normalized (u,v) of the opponent's video. Returns the shot id or -1. */
  fire(u: number, v: number): number {
    if (this.phase !== 'fighting') return -1;
    const shotId = this.nextShotId++;
    this.net.send({ type: 'shot', shotId, u, v, t: this.hooks.now() });
    return shotId;
  }

  /** Send my aim on the opponent's video (rate-limited to ~15 Hz). */
  sendAim(aim: { u: number; v: number } | null): void {
    const now = this.hooks.now();
    if (now - this.lastAimSent < 66) return;
    this.lastAimSent = now;
    this.net.send(aim ? { type: 'aim', u: aim.u, v: aim.v, on: true } : { type: 'aim', u: 0, v: 0, on: false });
  }

  sendFaceStatus(missing: boolean): void {
    this.net.send({ type: 'faceStatus', missing });
  }

  tick(): void {
    const now = this.hooks.now();
    if (this.connected && now - this.lastPing > 1000) {
      this.lastPing = now;
      this.net.send({ type: 'ping', t: now });
    }
    if (this.phase === 'countdown' && now >= this.countdownEnd) this.setPhase('fighting');
    // Resolve incoming shots whose bullet has "arrived".
    for (let i = 0; i < this.pending.length; ) {
      const p = this.pending[i];
      if (now < p.due) {
        i++;
        continue;
      }
      this.pending.splice(i, 1);
      this.resolveIncoming(p);
    }
    if (this.role === 'host' && this.pendingNextRound && now >= this.roundEndAt) {
      this.pendingNextRound = false;
      this.startRound(this.round + 1);
    }
  }

  private resolveIncoming(p: PendingHit): void {
    if (this.phase !== 'fighting') {
      this.net.send({ type: 'shotResult', shotId: p.shotId, zone: 'miss', hp: this.hp });
      return;
    }
    const f = this.hooks.face();
    const zone = classifyHit(p.u, p.v, f.box, f.missingMs);
    const dmg = DAMAGE[zone];
    this.hp = Math.max(0, this.hp - dmg);
    this.net.send({ type: 'shotResult', shotId: p.shotId, zone, hp: this.hp });
    if (dmg > 0) this.hooks.onDamaged?.(zone, dmg, p.u, p.v);
    if (this.hp <= 0) {
      if (this.role === 'host') this.hostHandleDeath(this.round, 'host'); // sets roundOver / matchOver
      else {
        this.net.send({ type: 'died', round: this.round });
        this.setPhase('roundOver');
      }
    }
  }

  private hostHandleDeath(round: number, loser: Role): void {
    if (round !== this.round || this.deadRounds.has(round)) return;
    this.deadRounds.add(round);
    const winner: Role = loser === 'host' ? 'guest' : 'host';
    this.scores[winner]++;
    const scores = { ...this.scores };
    if (scores[winner] >= WINS_NEEDED) {
      this.net.send({ type: 'matchEnd', winner, scores });
      this.setPhase('matchOver');
      this.hooks.onMatch?.(winner, scores);
    } else {
      this.net.send({ type: 'roundEnd', round, winner, scores });
      this.setPhase('roundOver');
      this.hooks.onRound?.(winner, scores);
      this.roundEndAt = this.hooks.now() + ROUND_END_PAUSE_MS;
      this.pendingNextRound = true;
    }
  }

  handle(m: NetMessage): void {
    const now = this.hooks.now();
    switch (m.type) {
      case 'hello':
        break;
      case 'ready':
        this.remoteReady = true;
        this.maybeStart();
        break;
      case 'ping':
        this.net.send({ type: 'pong', t: m.t });
        break;
      case 'pong':
        this.rtt = this.rtt ? this.rtt * 0.7 + (now - m.t) * 0.3 : now - m.t;
        break;
      case 'aim':
        this.oppAim = m.on ? { u: m.u, v: m.v } : null;
        break;
      case 'faceStatus':
        this.oppFaceMissing = m.missing;
        break;
      case 'shot': {
        // Bullet travel: resolve after ~300 ms from when it was fired (minus one-way latency).
        const delay = Math.max(0, BULLET_TRAVEL_MS - this.rtt / 2);
        this.pending.push({ due: now + delay, shotId: m.shotId, u: m.u, v: m.v });
        this.hooks.onIncomingShot?.(m.u, m.v);
        break;
      }
      case 'shotResult':
        this.oppHp = m.hp;
        this.hooks.onShotResult?.(m.shotId, m.zone, DAMAGE[m.zone]);
        break;
      case 'died':
        if (this.role === 'host') {
          this.oppHp = 0;
          this.hostHandleDeath(m.round, 'guest');
        }
        break;
      case 'roundStart':
        if (this.role === 'guest') {
          this.scores = { ...m.scores };
          this.beginCountdown(m.round, Math.max(0, m.startInMs - this.rtt / 2));
        }
        break;
      case 'roundEnd':
        if (this.role === 'guest') {
          this.scores = { ...m.scores };
          this.setPhase('roundOver');
          this.hooks.onRound?.(m.winner, this.scores);
        }
        break;
      case 'matchEnd':
        if (this.role === 'guest') {
          this.scores = { ...m.scores };
          this.setPhase('matchOver');
          this.hooks.onMatch?.(m.winner, this.scores);
        }
        break;
      case 'rematch':
        this.scores = { host: 0, guest: 0 };
        this.round = 0;
        this.deadRounds.clear();
        if (this.role === 'host') this.startRound(1);
        break;
    }
  }
}
