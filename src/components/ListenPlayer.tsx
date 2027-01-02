"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  HeadphonesIcon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
  XIcon,
} from "lucide-react";
import { haptic } from "@/lib/haptics";
import {
  getKokoroBackend,
  isKokoroLoaded,
  KOKORO_VOICES,
  loadKokoroModel,
  loadTtsPrefs,
  saveTtsPrefs,
  splitIntoSentences,
  synthesizeSentenceUrl,
  TTS_SPEEDS,
  type KokoroBackend,
  type KokoroVoiceId,
  type TtsPrefs,
} from "@/lib/kokoroTts";

type ListenPlayerProps = {
  open: boolean;
  title: string;
  subtitle?: string | null;
  text: string;
  /** Optional pre-split sentences (e.g. mapped 1:1 to book CFIs for live highlighting). */
  sentencesOverride?: readonly string[];
  /** Optional 0..1 fraction to start at (e.g. current scroll position in an article). */
  initialFraction?: number;
  /** Optional token that forces a fresh session when the user turns a page manually. */
  sessionKey?: string | number;
  glassClass: string;
  fg: string;
  muted: string;
  onSentenceChange?: (index: number, sentence: string) => void;
  onPlaybackChange?: (playing: boolean) => void;
  onFinished?: () => void;
  onClose: () => void;
};

/**
 * Floating neural Listen-Along player powered by local Kokoro-82M (`kokoro-js`).
 * Mounts cleanly per chapter/article text so playback state resets without effect cascades.
 */
export function ListenPlayer(props: ListenPlayerProps) {
  if (!props.open) return null;
  const key =
    props.sessionKey !== undefined
      ? String(props.sessionKey)
      : `${props.text.slice(0, 120)}:${props.text.length}:${Math.round((props.initialFraction ?? 0) * 100)}`;
  return <ListenPlayerActive key={key} {...props} />;
}

function ListenPlayerActive({
  title,
  subtitle,
  text,
  sentencesOverride,
  initialFraction = 0,
  glassClass,
  fg,
  muted,
  onSentenceChange,
  onPlaybackChange,
  onFinished,
  onClose,
}: Omit<ListenPlayerProps, "open" | "sessionKey">) {
  const sentences = useMemo(
    () => (sentencesOverride ? [...sentencesOverride] : splitIntoSentences(text)),
    [sentencesOverride, text],
  );
  const [prefs, setPrefs] = useState<TtsPrefs>(() => loadTtsPrefs());
  const [index, setIndex] = useState(() => {
    if (!sentences.length || initialFraction <= 0) return 0;
    return Math.min(sentences.length - 1, Math.max(0, Math.floor(initialFraction * sentences.length)));
  });
  const [playing, setPlaying] = useState(() => sentences.length > 0);
  const [phase, setPhase] = useState<"idle" | "downloading" | "generating" | "playing" | "error">("idle");
  const [downloadPct, setDownloadPct] = useState(0);
  const [backend, setBackend] = useState<KokoroBackend | null>(() => getKokoroBackend());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cacheRef = useRef<Map<string, Promise<string>>>(new Map());
  const urlsRef = useRef<string[]>([]);
  const runIdRef = useRef(0);
  const prefsRef = useRef(prefs);
  const onSentenceChangeRef = useRef(onSentenceChange);
  const onPlaybackChangeRef = useRef(onPlaybackChange);
  const onFinishedRef = useRef(onFinished);

  useEffect(() => {
    prefsRef.current = prefs;
    onSentenceChangeRef.current = onSentenceChange;
    onPlaybackChangeRef.current = onPlaybackChange;
    onFinishedRef.current = onFinished;
    if (audioRef.current) {
      audioRef.current.playbackRate = prefs.speed;
    }
  }, [prefs, onSentenceChange, onPlaybackChange, onFinished]);

  const clearCache = useCallback(() => {
    cacheRef.current.clear();
    for (const u of urlsRef.current) URL.revokeObjectURL(u);
    urlsRef.current = [];
  }, []);

  const stopAudio = useCallback(() => {
    runIdRef.current++;
    const a = audioRef.current;
    if (a) {
      a.pause();
      a.onended = null;
      a.onerror = null;
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopAudio();
      clearCache();
      onPlaybackChangeRef.current?.(false);
    };
  }, [stopAudio, clearCache]);

  // Notify parent when playing state changes
  useEffect(() => {
    onPlaybackChangeRef.current?.(playing);
  }, [playing]);

  const getSentenceUrl = useCallback(
    (idx: number, voice: KokoroVoiceId): Promise<string> => {
      const key = `${voice}:${idx}`;
      const hit = cacheRef.current.get(key);
      if (hit) return hit;
      const s = sentences[idx];
      const p = synthesizeSentenceUrl(s, voice, (pct, b) => {
        setDownloadPct(pct);
        setBackend(b);
      }).then((url) => {
        urlsRef.current.push(url);
        return url;
      });
      cacheRef.current.set(key, p);
      return p;
    },
    [sentences],
  );

  // Core playback loop with next-sentence prefetching
  useEffect(() => {
    if (!playing || sentences.length === 0 || index >= sentences.length) return;

    const myRun = ++runIdRef.current;
    const voice = prefs.voice;

    (async () => {
      try {
        setErrorMsg(null);
        if (!isKokoroLoaded()) {
          setPhase("downloading");
          const b = await loadKokoroModel((pct, bk) => {
            if (runIdRef.current === myRun) {
              setDownloadPct(pct);
              setBackend(bk);
            }
          });
          if (runIdRef.current === myRun) setBackend(b);
        }
        if (runIdRef.current !== myRun) return;

        setPhase("generating");
        const url = await getSentenceUrl(index, voice);
        if (runIdRef.current !== myRun) return;

        // Prefetch the next 2 sentences in the background worker for gap-free transitions
        for (let lookahead = 1; lookahead <= 2; lookahead++) {
          if (index + lookahead < sentences.length) {
            void getSentenceUrl(index + lookahead, voice).catch(() => {});
          }
        }

        let audio = audioRef.current;
        if (!audio) {
          audio = new Audio();
          audioRef.current = audio;
        }
        audio.src = url;
        audio.playbackRate = prefsRef.current.speed;
        audio.onended = () => {
          if (runIdRef.current !== myRun) return;
          if (index + 1 >= sentences.length) {
            setPlaying(false);
            setPhase("idle");
            onFinishedRef.current?.();
          } else {
            setIndex((i) => i + 1);
          }
        };
        audio.onerror = () => {
          if (runIdRef.current !== myRun) return;
          setPhase("error");
          setErrorMsg("Audio playback interrupted");
          setPlaying(false);
        };

        await audio.play();
        if (runIdRef.current === myRun) {
          setPhase("playing");
          onSentenceChangeRef.current?.(index, sentences[index] ?? "");
        }
      } catch (err) {
        if (runIdRef.current !== myRun) return;
        setPhase("error");
        setErrorMsg(err instanceof Error ? err.message : "Could not load voice");
        setPlaying(false);
      }
    })();

    return () => {
      stopAudio();
    };
  }, [playing, index, prefs.voice, sentences, getSentenceUrl, stopAudio]);

  // Lock-screen / headset Media Session integration
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: subtitle || "Lemon Reader",
      });
      navigator.mediaSession.setActionHandler("play", () => setPlaying(true));
      navigator.mediaSession.setActionHandler("pause", () => {
        stopAudio();
        setPlaying(false);
      });
      navigator.mediaSession.setActionHandler("previoustrack", () => {
        setIndex((i) => Math.max(0, i - 1));
      });
      navigator.mediaSession.setActionHandler("nexttrack", () => {
        setIndex((i) => Math.min(sentences.length - 1, i + 1));
      });
    } catch {
      /* ignore unsupported mediaSession actions */
    }
  }, [title, subtitle, sentences.length, stopAudio]);

  const currentVoice = KOKORO_VOICES.find((v) => v.id === prefs.voice) ?? KOKORO_VOICES[0];

  const updatePrefs = (patch: Partial<TtsPrefs>) => {
    setPrefs((old) => {
      const next = { ...old, ...patch };
      saveTtsPrefs(next);
      return next;
    });
  };

  const cycleSpeed = () => {
    haptic("tick");
    const i = TTS_SPEEDS.indexOf(prefs.speed);
    const next = TTS_SPEEDS[(i + 1) % TTS_SPEEDS.length];
    updatePrefs({ speed: next });
  };

  const cycleVoice = () => {
    haptic("tick");
    const i = KOKORO_VOICES.findIndex((v) => v.id === prefs.voice);
    const next = KOKORO_VOICES[(i + 1) % KOKORO_VOICES.length];
    updatePrefs({ voice: next.id });
  };

  const togglePlay = () => {
    haptic("tap");
    if (playing) {
      stopAudio();
      setPlaying(false);
      setPhase("idle");
    } else {
      if (index >= sentences.length) setIndex(0);
      setPlaying(true);
    }
  };

  return (
    <div
      className={`sheet-in fixed inset-x-3 z-30 mx-auto max-w-md rounded-[28px] px-3.5 py-2.5 ${glassClass}`}
      style={{ bottom: "calc(env(safe-area-inset-bottom) + 12px)", color: fg }}
      role="region"
      aria-label="Listen along player"
    >
      {/* Compact status bar (only shows download progress / preparing / error / chapter progress + close) */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] font-medium" style={{ color: muted }}>
          <HeadphonesIcon className="size-3.5 shrink-0 text-lemon-deep" />
          {phase === "downloading" ? (
            <span className="truncate tabular-nums">
              Loading voice{backend === "webgpu" ? " (WebGPU)" : ""} · {downloadPct}%
            </span>
          ) : phase === "generating" ? (
            <span>Preparing…</span>
          ) : phase === "error" ? (
            <span className="truncate text-red-500">{errorMsg ?? "Voice error"}</span>
          ) : sentences.length === 0 ? (
            <span>Nothing to read here</span>
          ) : (
            <span className="truncate tabular-nums">
              {Math.min(index + 1, sentences.length)} / {sentences.length}
              {subtitle ? ` · ${subtitle}` : ""}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            haptic("tick");
            stopAudio();
            onClose();
          }}
          aria-label="Close listen player"
          className="-mr-1 grid size-7 shrink-0 place-items-center rounded-full opacity-65 active:scale-90"
        >
          <XIcon className="size-4" />
        </button>
      </div>

      {phase === "downloading" && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-current/10">
          <div
            className="h-full rounded-full bg-lemon transition-[width] duration-200"
            style={{ width: `${Math.max(6, downloadPct)}%` }}
          />
        </div>
      )}

      {/* Controls row */}
      <div className="mt-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={cycleVoice}
          className="rounded-full px-3 py-1.5 text-xs font-medium transition-transform active:scale-95"
          style={{ background: "rgba(127,127,127,0.14)" }}
          title="Switch voice"
        >
          {currentVoice.label} · {currentVoice.accent}
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={index <= 0}
            onClick={() => {
              haptic("tick");
              setIndex((i) => Math.max(0, i - 1));
            }}
            aria-label="Previous sentence"
            className="grid size-9 place-items-center rounded-full transition-transform active:scale-90 disabled:opacity-35"
          >
            <SkipBackIcon className="size-4" />
          </button>

          <button
            type="button"
            disabled={sentences.length === 0}
            onClick={togglePlay}
            aria-label={playing ? "Pause" : "Play"}
            className="grid size-11 place-items-center rounded-full bg-lemon text-on-lemon transition-transform active:scale-92 disabled:opacity-45"
          >
            {playing && (phase === "downloading" || phase === "generating") ? (
              <span className="size-4 animate-spin rounded-full border-2 border-on-lemon/30 border-t-on-lemon" />
            ) : playing ? (
              <PauseIcon className="size-5 fill-current" />
            ) : (
              <PlayIcon className="size-5 translate-x-0.5 fill-current" />
            )}
          </button>

          <button
            type="button"
            disabled={index >= sentences.length - 1}
            onClick={() => {
              haptic("tick");
              setIndex((i) => Math.min(sentences.length - 1, i + 1));
            }}
            aria-label="Next sentence"
            className="grid size-9 place-items-center rounded-full transition-transform active:scale-90 disabled:opacity-35"
          >
            <SkipForwardIcon className="size-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={cycleSpeed}
          className="min-w-[52px] rounded-full px-3 py-1.5 text-center text-xs font-semibold tabular-nums transition-transform active:scale-95"
          style={{ background: "rgba(127,127,127,0.14)" }}
          title="Change playback speed"
        >
          {prefs.speed}×
        </button>
      </div>
    </div>
  );
}
