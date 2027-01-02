"use client";

import { splitWithOffsets } from "./listenSync";

export type KokoroVoiceId =
  | "af_heart"
  | "af_bella"
  | "am_michael"
  | "bf_emma"
  | "bm_george";

export const KOKORO_VOICES: ReadonlyArray<{ id: KokoroVoiceId; label: string; accent: string }> = [
  { id: "af_heart", label: "Heart", accent: "US" },
  { id: "af_bella", label: "Bella", accent: "US" },
  { id: "am_michael", label: "Michael", accent: "US" },
  { id: "bf_emma", label: "Emma", accent: "UK" },
  { id: "bm_george", label: "George", accent: "UK" },
];

export const TTS_SPEEDS = [0.85, 1, 1.15, 1.3, 1.5] as const;
export type TtsSpeed = (typeof TTS_SPEEDS)[number];
export type KokoroBackend = "webgpu" | "wasm";

const PREF_KEY = "lemon-tts-prefs";

export type TtsPrefs = {
  voice: KokoroVoiceId;
  speed: TtsSpeed;
};

export const DEFAULT_TTS_PREFS: TtsPrefs = {
  voice: "af_heart",
  speed: 1,
};

export function loadTtsPrefs(): TtsPrefs {
  if (typeof window === "undefined") return DEFAULT_TTS_PREFS;
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (!raw) return DEFAULT_TTS_PREFS;
    const parsed = JSON.parse(raw) as Partial<TtsPrefs>;
    const voice = KOKORO_VOICES.some((v) => v.id === parsed.voice)
      ? (parsed.voice as KokoroVoiceId)
      : DEFAULT_TTS_PREFS.voice;
    const speed = TTS_SPEEDS.includes(parsed.speed as TtsSpeed)
      ? (parsed.speed as TtsSpeed)
      : DEFAULT_TTS_PREFS.speed;
    return { voice, speed };
  } catch {
    return DEFAULT_TTS_PREFS;
  }
}

export function saveTtsPrefs(prefs: TtsPrefs) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore quota errors */
  }
}

/**
 * Split book/article text into complete, natural sentences (respecting initials & abbreviations).
 */
export function splitIntoSentences(raw: string): string[] {
  const cleaned = raw
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!cleaned) return [];
  return splitWithOffsets(cleaned).map((c) => c.text);
}

/** Extract clean readable text from an HTML string (used for saved Journal articles). */
export function htmlToReadableText(html: string): string {
  if (typeof document === "undefined") {
    return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }
  const div = document.createElement("div");
  div.innerHTML = html;
  for (const el of div.querySelectorAll("script, style, noscript, svg")) {
    el.remove();
  }
  return (div.innerText || div.textContent || "").trim();
}

// ---- Off-main-thread Kokoro Web Worker client ----

type WorkerResponse =
  | { type: "progress"; pct: number; backend: KokoroBackend }
  | { type: "ready"; id: number; backend: KokoroBackend }
  | { type: "audio"; id: number; wav: ArrayBuffer; backend: KokoroBackend }
  | { type: "error"; id: number; message: string };

type PendingJob = {
  resolve: (val: { url?: string; backend: KokoroBackend }) => void;
  reject: (err: Error) => void;
};

let worker: Worker | null = null;
let loaded = false;
let activeBackend: KokoroBackend | null = null;
let nextId = 1;
const pending = new Map<number, PendingJob>();
const progressListeners = new Set<(pct: number, backend: KokoroBackend) => void>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./kokoro.worker.ts", import.meta.url), { type: "module" });
  worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
    const msg = event.data;
    if (msg.type === "progress") {
      activeBackend = msg.backend;
      for (const fn of progressListeners) fn(msg.pct, msg.backend);
      return;
    }
    const job = pending.get(msg.id);
    if (!job) return;
    pending.delete(msg.id);
    if (msg.type === "error") {
      job.reject(new Error(msg.message));
      return;
    }
    loaded = true;
    activeBackend = msg.backend;
    if (msg.type === "ready") {
      job.resolve({ backend: msg.backend });
    } else if (msg.type === "audio") {
      const url = URL.createObjectURL(new Blob([msg.wav], { type: "audio/wav" }));
      job.resolve({ url, backend: msg.backend });
    }
  });
  worker.addEventListener("error", (err) => {
    const error = new Error(err.message || "Kokoro voice worker failed");
    for (const [, job] of pending) job.reject(error);
    pending.clear();
    worker?.terminate();
    worker = null;
    loaded = false;
  });
  return worker;
}

export function isKokoroLoaded(): boolean {
  return loaded;
}

export function getKokoroBackend(): KokoroBackend | null {
  return activeBackend;
}

/** Preload Kokoro-82M off the main thread (WebGPU when available, WASM q8 fallback). */
export async function loadKokoroModel(
  onProgress?: (pct: number, backend: KokoroBackend) => void,
): Promise<KokoroBackend> {
  if (loaded && activeBackend) {
    onProgress?.(100, activeBackend);
    return activeBackend;
  }
  if (onProgress) progressListeners.add(onProgress);
  try {
    const w = getWorker();
    const id = nextId++;
    const res = await new Promise<{ backend: KokoroBackend }>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage({ type: "preload", id });
    });
    onProgress?.(100, res.backend);
    return res.backend;
  } finally {
    if (onProgress) progressListeners.delete(onProgress);
  }
}

/** Synthesize a single sentence in the background Web Worker and return a `blob:` URL. */
export async function synthesizeSentenceUrl(
  text: string,
  voice: KokoroVoiceId,
  onProgress?: (pct: number, backend: KokoroBackend) => void,
): Promise<string> {
  if (onProgress) progressListeners.add(onProgress);
  try {
    const w = getWorker();
    const id = nextId++;
    const res = await new Promise<{ url?: string; backend: KokoroBackend }>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage({ type: "synthesize", id, text, voice });
    });
    if (!res.url) throw new Error("Could not synthesize audio");
    return res.url;
  } finally {
    if (onProgress) progressListeners.delete(onProgress);
  }
}
