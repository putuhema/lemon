/// <reference lib="webworker" />

import { KokoroTTS } from "kokoro-js";

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";

type WorkerRequest =
  | { type: "preload"; id: number }
  | { type: "synthesize"; id: number; text: string; voice: string };

type WorkerResponse =
  | { type: "progress"; pct: number; backend: "webgpu" | "wasm" }
  | { type: "ready"; id: number; backend: "webgpu" | "wasm" }
  | { type: "audio"; id: number; wav: ArrayBuffer; backend: "webgpu" | "wasm" }
  | { type: "error"; id: number; message: string };

let model: KokoroTTS | null = null;
let backend: "webgpu" | "wasm" = "wasm";
let modelPromise: Promise<KokoroTTS> | null = null;
let queue: Promise<void> = Promise.resolve();

async function detectWebGpu(): Promise<boolean> {
  try {
    const gpu = (self.navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } })?.gpu;
    if (!gpu?.requestAdapter) return false;
    const adapter = await gpu.requestAdapter();
    return !!adapter;
  } catch {
    return false;
  }
}

async function getModel(): Promise<KokoroTTS> {
  if (model) return model;
  if (!modelPromise) {
    modelPromise = (async () => {
      const hasGpu = await detectWebGpu();
      const postProgress = (b: "webgpu" | "wasm") => (info: { status: string; progress?: number }) => {
        if ("progress" in info && typeof info.progress === "number" && Number.isFinite(info.progress)) {
          const msg: WorkerResponse = {
            type: "progress",
            pct: Math.max(0, Math.min(100, Math.round(info.progress))),
            backend: b,
          };
          self.postMessage(msg);
        }
      };

      if (hasGpu) {
        try {
          backend = "webgpu";
          const tts = await KokoroTTS.from_pretrained(MODEL_ID, {
            dtype: "fp32",
            device: "webgpu",
            progress_callback: postProgress("webgpu"),
          });
          model = tts;
          return tts;
        } catch {
          // Fall back to quantized WASM if WebGPU fails on this device/driver
        }
      }

      backend = "wasm";
      const tts = await KokoroTTS.from_pretrained(MODEL_ID, {
        dtype: "q8",
        device: "wasm",
        progress_callback: postProgress("wasm"),
      });
      model = tts;
      return tts;
    })().catch((err) => {
      modelPromise = null;
      throw err;
    });
  }
  return modelPromise;
}

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  queue = queue.then(async () => {
    try {
      const tts = await getModel();
      if (req.type === "preload") {
        const msg: WorkerResponse = { type: "ready", id: req.id, backend };
        self.postMessage(msg);
        return;
      }
      const res = await tts.generate(req.text, { voice: req.voice as Parameters<KokoroTTS["generate"]>[1] extends { voice?: infer V } ? V : never });
      const wav = await res.toBlob().arrayBuffer();
      const msg: WorkerResponse = { type: "audio", id: req.id, wav, backend };
      self.postMessage(msg, [wav]);
    } catch (err) {
      const msg: WorkerResponse = {
        type: "error",
        id: req.id,
        message: err instanceof Error ? err.message : "Voice synthesis failed",
      };
      self.postMessage(msg);
    }
  });
});
