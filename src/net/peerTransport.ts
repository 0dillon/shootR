// WebRTC transport via PeerJS: one reliable JSON data channel + one media call
// (camera video) between host and guest. Host registers a peer id derived from
// a 5-character room code on the public PeerJS signaling server; the guest
// connects to it. The guest auto-reconnects for 60 s after a drop.

import { Peer, type DataConnection, type MediaConnection, type PeerOptions } from 'peerjs';
import { isNetMessage, makeRoomCode, type ConnStatus, type NetMessage, type NetTransport, type Role } from './types';

const ID_PREFIX = 'shootr-v1-';
const RECONNECT_WINDOW_MS = 60_000;

export interface IceConfig {
  turnUrl?: string;
  turnUser?: string;
  turnCred?: string;
}

function peerOptions(ice: IceConfig): Partial<PeerOptions> {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  if (ice.turnUrl) iceServers.push({ urls: ice.turnUrl, username: ice.turnUser || undefined, credential: ice.turnCred || undefined });
  return { config: { iceServers }, debug: 1 };
}

export class PeerTransport implements NetTransport {
  status: ConnStatus = 'idle';
  roomCode: string;
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private call: MediaConnection | null = null;
  private localStream: MediaStream | null = null;
  private msgCbs: Array<(m: NetMessage) => void> = [];
  private statusCbs: Array<(s: ConnStatus, d?: string) => void> = [];
  private streamCbs: Array<(s: MediaStream) => void> = [];
  private closed = false;
  private reconnectTimer = 0;
  private dropAt = 0;

  constructor(readonly role: Role, code: string | null, private ice: IceConfig = {}) {
    this.roomCode = code ?? makeRoomCode();
  }

  onMessage(cb: (m: NetMessage) => void): void {
    this.msgCbs.push(cb);
  }
  onStatus(cb: (s: ConnStatus, d?: string) => void): void {
    this.statusCbs.push(cb);
  }
  onRemoteStream(cb: (s: MediaStream) => void): void {
    this.streamCbs.push(cb);
  }

  private setStatus(s: ConnStatus, detail?: string): void {
    this.status = s;
    for (const cb of this.statusCbs) cb(s, detail);
  }

  async start(localStream: MediaStream | null): Promise<void> {
    this.localStream = localStream;
    this.setStatus('starting');
    if (this.role === 'host') await this.startHost(0);
    else await this.startGuest();
  }

  private startHost(attempt: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const peer = new Peer(ID_PREFIX + this.roomCode, peerOptions(this.ice));
      this.peer = peer;
      peer.on('open', () => {
        this.setStatus('waiting');
        resolve();
      });
      peer.on('connection', (c) => this.adoptConnection(c));
      peer.on('call', (call) => {
        this.call?.close();
        this.call = call;
        call.answer(this.localStream ?? undefined);
        call.on('stream', (s) => this.emitStream(s));
      });
      peer.on('disconnected', () => {
        if (!this.closed) peer.reconnect(); // signaling dropped; P2P links stay up
      });
      peer.on('error', (err) => {
        if (err.type === 'unavailable-id' && attempt < 4) {
          peer.destroy();
          this.roomCode = makeRoomCode();
          this.startHost(attempt + 1).then(resolve, reject);
          return;
        }
        this.setStatus('error', `${err.type}: ${err.message}`);
        reject(err);
      });
    });
  }

  private startGuest(): Promise<void> {
    return new Promise((resolve, reject) => {
      const peer = new Peer(peerOptions(this.ice));
      this.peer = peer;
      let opened = false;
      peer.on('open', () => {
        opened = true;
        this.connectToHost();
        resolve();
      });
      peer.on('call', (call) => {
        // Host may call back after a reconnect.
        this.call?.close();
        this.call = call;
        call.answer(this.localStream ?? undefined);
        call.on('stream', (s) => this.emitStream(s));
      });
      peer.on('disconnected', () => {
        if (!this.closed) peer.reconnect();
      });
      peer.on('error', (err) => {
        if (err.type === 'peer-unavailable') {
          if (this.dropAt) this.scheduleReconnect();
          else this.setStatus('error', `Room ${this.roomCode} not found. Check the code and that the host is waiting.`);
          return;
        }
        this.setStatus('error', `${err.type}: ${err.message}`);
        if (!opened) reject(err);
      });
    });
  }

  private connectToHost(): void {
    if (!this.peer || this.closed) return;
    this.setStatus(this.dropAt ? 'reconnecting' : 'connecting');
    const c = this.peer.connect(ID_PREFIX + this.roomCode, { reliable: true, serialization: 'json' });
    this.adoptConnection(c);
    if (this.localStream) {
      this.call?.close();
      const call = this.peer.call(ID_PREFIX + this.roomCode, this.localStream);
      this.call = call;
      call.on('stream', (s) => this.emitStream(s));
    }
  }

  private adoptConnection(c: DataConnection): void {
    if (this.conn && this.conn !== c) this.conn.close();
    this.conn = c;
    c.on('open', () => {
      if (this.conn !== c) return;
      this.dropAt = 0;
      clearTimeout(this.reconnectTimer);
      this.setStatus('connected');
    });
    c.on('data', (d) => {
      if (this.conn === c && isNetMessage(d)) for (const cb of this.msgCbs) cb(d);
    });
    const onDrop = () => {
      if (this.conn !== c || this.closed) return;
      this.conn = null;
      if (this.role === 'guest') {
        if (!this.dropAt) this.dropAt = performance.now();
        this.scheduleReconnect();
      } else this.setStatus('waiting', 'Opponent disconnected — waiting for them to rejoin');
    };
    c.on('close', onDrop);
    c.on('error', onDrop);
  }

  private scheduleReconnect(): void {
    clearTimeout(this.reconnectTimer);
    if (performance.now() - this.dropAt > RECONNECT_WINDOW_MS) {
      this.setStatus('disconnected', 'Lost connection to host');
      return;
    }
    this.setStatus('reconnecting');
    this.reconnectTimer = window.setTimeout(() => this.connectToHost(), 2000);
  }

  private emitStream(s: MediaStream): void {
    for (const cb of this.streamCbs) cb(s);
  }

  send(msg: NetMessage): void {
    if (this.conn?.open) {
      try {
        this.conn.send(msg);
      } catch (e) {
        console.warn('send failed', e);
      }
    }
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.reconnectTimer);
    this.call?.close();
    this.conn?.close();
    this.peer?.destroy();
    this.setStatus('idle');
  }
}
