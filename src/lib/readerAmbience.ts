"use client";

/**
 * 100% offline, zero-asset cozy reading ambience & soft page-turn sound
 * synthesized cleanly with the Web Audio API.
 */

export type AmbienceMode = "off" | "rain" | "fire" | "library";

export const AMBIENCE_OPTIONS: ReadonlyArray<{ id: AmbienceMode; label: string; emoji: string }> = [
  { id: "off", label: "Quiet", emoji: "🤫" },
  { id: "rain", label: "Rain", emoji: "🌧️" },
  { id: "fire", label: "Fire", emoji: "🔥" },
  { id: "library", label: "Cozy hum", emoji: "📚" },
];

const PREF_KEY = "lemon-ambience-v1";

export type AmbiencePrefs = {
  mode: AmbienceMode;
  volume: number; // 0..1
  pageSound: boolean;
};

export const DEFAULT_AMBIENCE_PREFS: AmbiencePrefs = {
  mode: "off",
  volume: 0.35,
  pageSound: false,
};

export function loadAmbiencePrefs(): AmbiencePrefs {
  if (typeof window === "undefined") return DEFAULT_AMBIENCE_PREFS;
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (!raw) return DEFAULT_AMBIENCE_PREFS;
    const parsed = JSON.parse(raw) as Partial<AmbiencePrefs>;
    const mode: AmbienceMode =
      parsed.mode === "rain" || parsed.mode === "fire" || parsed.mode === "library" ? parsed.mode : "off";
    const volume =
      typeof parsed.volume === "number" && Number.isFinite(parsed.volume)
        ? Math.min(1, Math.max(0.05, parsed.volume))
        : DEFAULT_AMBIENCE_PREFS.volume;
    return { mode, volume, pageSound: !!parsed.pageSound };
  } catch {
    return DEFAULT_AMBIENCE_PREFS;
  }
}

export function saveAmbiencePrefs(prefs: AmbiencePrefs) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {}
}

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

function makeNoiseBuffer(ctx: AudioContext, seconds: number, kind: "pink" | "brown"): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buf.getChannelData(0);
  if (kind === "brown") {
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
  } else {
    // Paul Kellet's refined pink noise filter
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
      b6 = white * 0.115926;
    }
  }
  return buf;
}

export class ReaderAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private stopNodes: Array<() => void> = [];
  private crackleTimer: ReturnType<typeof setInterval> | null = null;
  private currentMode: AmbienceMode = "off";
  private volume = 0.35;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setVolume(vol: number) {
    this.volume = Math.min(1, Math.max(0.05, vol));
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.volume * 0.45, now, 0.08);
    }
  }

  setMode(mode: AmbienceMode, volume = this.volume) {
    this.volume = Math.min(1, Math.max(0.05, volume));
    if (mode === this.currentMode) {
      this.setVolume(this.volume);
      return;
    }
    this.stopAmbience();
    this.currentMode = mode;
    if (mode === "off") return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, ctx.currentTime);
    master.gain.exponentialRampToValueAtTime(Math.max(0.001, this.volume * 0.45), ctx.currentTime + 0.35);
    master.connect(ctx.destination);
    this.masterGain = master;

    if (mode === "rain") {
      const src = ctx.createBufferSource();
      src.buffer = makeNoiseBuffer(ctx, 4, "pink");
      src.loop = true;

      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 420;

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 3400;

      // Gentle rain swell LFO
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.14;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 450;
      lfo.connect(lfoGain);
      lfoGain.connect(lp.frequency);

      src.connect(hp);
      hp.connect(lp);
      lp.connect(master);
      src.start();
      lfo.start();
      this.stopNodes.push(() => {
        try { src.stop(); } catch {}
        try { lfo.stop(); } catch {}
        src.disconnect();
        lfo.disconnect();
      });
    } else if (mode === "library") {
      const src = ctx.createBufferSource();
      src.buffer = makeNoiseBuffer(ctx, 5, "brown");
      src.loop = true;

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 380;

      const gain = ctx.createGain();
      gain.gain.value = 1.25;

      src.connect(lp);
      lp.connect(gain);
      gain.connect(master);
      src.start();
      this.stopNodes.push(() => {
        try { src.stop(); } catch {}
        src.disconnect();
      });
    } else if (mode === "fire") {
      // Warm hearth rumble
      const src = ctx.createBufferSource();
      src.buffer = makeNoiseBuffer(ctx, 4, "brown");
      src.loop = true;

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 240;

      src.connect(lp);
      lp.connect(master);
      src.start();
      this.stopNodes.push(() => {
        try { src.stop(); } catch {}
        src.disconnect();
      });

      // Occasional soft crackle pops
      this.crackleTimer = setInterval(() => {
        if (!this.ctx || !this.masterGain || this.ctx.state !== "running") return;
        if (Math.random() > 0.45) return;
        const t = this.ctx.currentTime;
        const clickBuf = this.ctx.createBuffer(1, 220, this.ctx.sampleRate);
        const ch = clickBuf.getChannelData(0);
        for (let i = 0; i < ch.length; i++) {
          ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / 38);
        }
        const pop = this.ctx.createBufferSource();
        pop.buffer = clickBuf;
        const bp = this.ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 1400 + Math.random() * 2200;
        bp.Q.value = 1.8;
        const g = this.ctx.createGain();
        g.gain.value = 0.25 + Math.random() * 0.45;
        pop.connect(bp);
        bp.connect(g);
        g.connect(this.masterGain);
        pop.start(t);
      }, 280);
    }
  }

  /** Ultra-subtle ~55ms paper-brush sound on page turn. */
  playPageWhisper() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = 0.062;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.sin((i / len) * Math.PI);
      ch[i] = (Math.random() * 2 - 1) * env * env;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1900, now);
    bp.frequency.exponentialRampToValueAtTime(950, now + dur);
    bp.Q.value = 1.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  pause() {
    if (this.ctx && this.ctx.state === "running") {
      this.ctx.suspend().catch(() => {});
    }
  }

  resume() {
    if (this.currentMode !== "off" && this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  stopAmbience() {
    if (this.crackleTimer) {
      clearInterval(this.crackleTimer);
      this.crackleTimer = null;
    }
    const nodes = this.stopNodes;
    this.stopNodes = [];
    const master = this.masterGain;
    this.masterGain = null;
    if (master && this.ctx) {
      const now = this.ctx.currentTime;
      try {
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), now);
        master.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      } catch {}
      setTimeout(() => {
        for (const fn of nodes) fn();
        try { master.disconnect(); } catch {}
      }, 210);
    } else {
      for (const fn of nodes) fn();
    }
    this.currentMode = "off";
  }

  destroy() {
    this.stopAmbience();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
