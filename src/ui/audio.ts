// Real recorded CC0 firearm sound effects (Desert Eagle, Thompson SMG,
// mechanical reload, dry click) + indoor range reverb + custom target hit voice clip.

const BASE = `${import.meta.env.BASE_URL}assets/`;
const HIT_SOUND_URL = `${BASE}hit-sound.mp4`;
const SFX_URLS = {
  pistol: `${BASE}sfx-pistol.ogg`,
  tommy: `${BASE}sfx-tommy.ogg`,
  reload: `${BASE}sfx-reload.ogg`,
  empty: `${BASE}sfx-empty.ogg`,
} as const;

type SfxKey = keyof typeof SFX_URLS;

export class Sfx {
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private bus: DynamicsCompressorNode | null = null;
  private room: ConvolverNode | null = null;
  private hitBuffer: AudioBuffer | null = null;
  private hitLoading = false;
  private sfxBuffers: Partial<Record<SfxKey, AudioBuffer>> = {};
  private sfxLoading = false;
  enabled = true;

  /** Must be called from a user gesture at least once (autoplay policy). */
  unlock(): void {
    if (!this.ctx) {
      try {
        const c = new AudioContext();
        this.ctx = c;

        const len = Math.floor(c.sampleRate * 0.5);
        this.noise = c.createBuffer(1, len, c.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

        // Master compressor so rapid 13 rps Tommy bursts stay punchy without clipping
        const bus = c.createDynamicsCompressor();
        bus.threshold.value = -8;
        bus.knee.value = 10;
        bus.ratio.value = 5;
        bus.attack.value = 0.002;
        bus.release.value = 0.12;
        bus.connect(c.destination);
        this.bus = bus;

        // Subtle 220 ms indoor shooting-range room tail
        const irLen = Math.floor(c.sampleRate * 0.22);
        const ir = c.createBuffer(2, irLen, c.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
          const out = ir.getChannelData(ch);
          for (let i = 0; i < irLen; i++) {
            out[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3.0);
          }
        }
        const conv = c.createConvolver();
        conv.buffer = ir;
        const rf = c.createBiquadFilter();
        rf.type = 'lowpass';
        rf.frequency.value = 2800;
        const rg = c.createGain();
        rg.gain.value = 0.22;
        conv.connect(rf).connect(rg).connect(bus);
        this.room = conv;
      } catch {
        this.ctx = null;
      }
    }
    void this.ctx?.resume();
    this.loadHitSound();
    this.loadFirearmSfx();
  }

  private loadFirearmSfx(): void {
    if (this.sfxLoading || !this.ctx) return;
    this.sfxLoading = true;
    const c = this.ctx;
    for (const [k, url] of Object.entries(SFX_URLS) as Array<[SfxKey, string]>) {
      if (this.sfxBuffers[k]) continue;
      fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((buf) => c.decodeAudioData(buf))
        .then((decoded) => {
          this.sfxBuffers[k] = decoded;
        })
        .catch(() => {
          /* synth fallback handles missing sample */
        });
    }
  }

  private loadHitSound(): void {
    if (this.hitBuffer || this.hitLoading || !this.ctx) return;
    this.hitLoading = true;
    const c = this.ctx;
    fetch(HIT_SOUND_URL)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((buf) => c.decodeAudioData(buf))
      .then((decoded) => {
        this.hitBuffer = decoded;
      })
      .catch(() => {
        /* fallback to HTMLAudioElement or synth */
      })
      .finally(() => {
        this.hitLoading = false;
      });
  }

  private playBuffer(buf: AudioBuffer | undefined, rate = 1, vol = 1, withRoom = false): boolean {
    if (!this.enabled) return true;
    const c = this.ctx;
    if (!c || !buf) return false;
    const s = c.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = vol;
    s.connect(g);
    g.connect(this.bus ?? c.destination);
    if (withRoom && this.room) g.connect(this.room);
    s.start();
    return true;
  }

  private playHitClip(rate = 1, vol = 1): boolean {
    if (!this.enabled) return true;
    if (this.playBuffer(this.hitBuffer ?? undefined, rate, vol, false)) return true;
    try {
      const a = new Audio(HIT_SOUND_URL);
      a.playbackRate = rate;
      a.volume = Math.min(1, vol);
      void a.play();
      return true;
    } catch {
      return false;
    }
  }

  private env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0): void {
    const c = this.ctx;
    if (!c || !this.enabled) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    this.env(g, t, vol, 0.003, dur);
    o.connect(g).connect(this.bus ?? c.destination);
    o.start(t);
    o.stop(t + dur + 0.04);
  }

  private fallbackNoise(dur: number, vol: number, freq: number): void {
    const c = this.ctx;
    if (!c || !this.enabled || !this.noise) return;
    const t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(240, t + dur);
    const g = c.createGain();
    this.env(g, t, vol, 0.002, dur);
    s.connect(f).connect(g).connect(this.bus ?? c.destination);
    s.start(t);
    s.stop(t + dur + 0.04);
  }

  /** Real recorded Desert Eagle pistol gunshot with subtle natural pitch jitter + range room tail. */
  shot(): void {
    const rate = 0.96 + Math.random() * 0.08;
    if (this.playBuffer(this.sfxBuffers.pistol, rate, 0.92, true)) return;
    this.fallbackNoise(0.14, 0.7, 2400);
    this.tone(180, 0.08, 'triangle', 0.6, 45);
  }

  /** Real recorded Thompson submachine gun gunshot for rapid full-auto bursts. */
  tommyShot(): void {
    const rate = 0.94 + Math.random() * 0.12;
    if (this.playBuffer(this.sfxBuffers.tommy, rate, 0.78, true)) return;
    this.fallbackNoise(0.08, 0.55, 2000);
    this.tone(160, 0.06, 'triangle', 0.48, 50);
  }

  tommyVoice(combo = 1): void {
    const rate = Math.min(1.28, 0.94 + Math.min(combo, 30) * 0.01 + (Math.random() - 0.5) * 0.06);
    if (!this.playHitClip(rate, 0.95)) this.tone(1200, 0.06, 'triangle', 0.2, 1600);
  }
  koSound(): void {
    this.tone(520, 0.12, 'triangle', 0.3, 880);
    this.tone(880, 0.22, 'triangle', 0.28, 1320, 0.1);
    if (!this.playHitClip(0.84, 1)) this.tone(240, 0.3, 'sawtooth', 0.25, 80);
  }
  /** Real recorded dry firing-pin click. */
  empty(): void {
    if (this.playBuffer(this.sfxBuffers.empty, 1, 0.7, false)) return;
    this.tone(1600, 0.015, 'triangle', 0.18, 850);
  }
  hit(): void {
    const jitter = 0.96 + Math.random() * 0.08;
    if (!this.playHitClip(jitter, 1)) this.tone(1200, 0.08, 'triangle', 0.25, 1600);
  }
  headshot(): void {
    this.tone(1500, 0.05, 'triangle', 0.18, 2200);
    if (!this.playHitClip(1.12, 1)) this.tone(2200, 0.1, 'triangle', 0.25, 2600, 0.06);
  }
  hurt(): void {
    this.tone(220, 0.25, 'sawtooth', 0.25, 90);
  }
  /** Real recorded magazine reload & slide rack. */
  reload(): void {
    if (this.playBuffer(this.sfxBuffers.reload, 1.05, 0.85, false)) return;
    this.tone(220, 0.05, 'triangle', 0.3, 90);
  }
  beep(high = false): void {
    this.tone(high ? 1320 : 660, high ? 0.25 : 0.12, 'sine', 0.3);
  }
  tick(): void {
    this.tone(1000, 0.02, 'sine', 0.1);
  }
  success(): void {
    this.tone(660, 0.1, 'sine', 0.25);
    this.tone(990, 0.15, 'sine', 0.25, undefined, 0.1);
  }
}
