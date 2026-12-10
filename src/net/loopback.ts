// In-memory transport pair for tests and local experiments.

import type { ConnStatus, NetMessage, NetTransport, Role } from './types';

export class LoopbackTransport implements NetTransport {
  status: ConnStatus = 'idle';
  peer: LoopbackTransport | null = null;
  /** Messages are queued and delivered on flush() so tests control timing. */
  readonly queue: NetMessage[] = [];
  private msgCbs: Array<(m: NetMessage) => void> = [];
  private statusCbs: Array<(s: ConnStatus) => void> = [];
  constructor(readonly role: Role, readonly roomCode = 'TEST1') {}

  static pair(): [LoopbackTransport, LoopbackTransport] {
    const a = new LoopbackTransport('host');
    const b = new LoopbackTransport('guest');
    a.peer = b;
    b.peer = a;
    return [a, b];
  }

  async start(): Promise<void> {
    this.status = 'connected';
    for (const cb of this.statusCbs) cb('connected');
  }
  send(msg: NetMessage): void {
    this.peer?.queue.push(JSON.parse(JSON.stringify(msg)) as NetMessage);
  }
  flush(): number {
    let n = 0;
    while (this.queue.length) {
      const m = this.queue.shift()!;
      for (const cb of this.msgCbs) cb(m);
      n++;
    }
    return n;
  }
  onMessage(cb: (m: NetMessage) => void): void {
    this.msgCbs.push(cb);
  }
  onStatus(cb: (s: ConnStatus) => void): void {
    this.statusCbs.push(cb);
  }
  onRemoteStream(): void {}
  close(): void {
    this.status = 'idle';
  }
}
