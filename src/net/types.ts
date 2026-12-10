// Network layer abstraction. The duel logic only talks to NetTransport, so the
// PeerJS (WebRTC P2P) implementation can later be replaced or augmented by a
// WebSocket relay for 3–4 players without touching game code.

import type { HitZone } from '../game/hitzones';

export type Role = 'host' | 'guest';

export type NetMessage =
  | { type: 'hello'; version: number }
  | { type: 'ready' }
  | { type: 'ping'; t: number }
  | { type: 'pong'; t: number }
  | { type: 'aim'; u: number; v: number; on: boolean }
  | { type: 'shot'; shotId: number; u: number; v: number; t: number }
  | { type: 'shotResult'; shotId: number; zone: HitZone; hp: number }
  | { type: 'faceStatus'; missing: boolean }
  | { type: 'roundStart'; round: number; startInMs: number; scores: { host: number; guest: number } }
  | { type: 'died'; round: number }
  | { type: 'roundEnd'; round: number; winner: Role; scores: { host: number; guest: number } }
  | { type: 'matchEnd'; winner: Role; scores: { host: number; guest: number } }
  | { type: 'rematch' };

export type ConnStatus = 'idle' | 'starting' | 'waiting' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error';

export interface NetTransport {
  readonly role: Role;
  /** Room code (host: assigned once started; guest: the code joined). */
  readonly roomCode: string;
  readonly status: ConnStatus;
  /** Start hosting / joining. Local camera stream is sent to the peer. */
  start(localStream: MediaStream | null): Promise<void>;
  send(msg: NetMessage): void;
  onMessage(cb: (m: NetMessage) => void): void;
  onStatus(cb: (s: ConnStatus, detail?: string) => void): void;
  onRemoteStream(cb: (s: MediaStream) => void): void;
  close(): void;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

export function makeRoomCode(rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 5; i++) s += ALPHABET[Math.floor(rand() * ALPHABET.length)];
  return s;
}

export function normalizeRoomCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

export function isValidRoomCode(code: string): boolean {
  return code.length === 5 && [...code].every((c) => ALPHABET.includes(c));
}

/** Minimal message validation for data arriving from the peer. */
export function isNetMessage(x: unknown): x is NetMessage {
  if (!x || typeof x !== 'object') return false;
  const t = (x as { type?: unknown }).type;
  return typeof t === 'string' && ['hello', 'ready', 'ping', 'pong', 'aim', 'shot', 'shotResult', 'faceStatus', 'roundStart', 'died', 'roundEnd', 'matchEnd', 'rematch'].includes(t);
}
