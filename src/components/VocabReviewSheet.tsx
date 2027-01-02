"use client";

import { useMemo, useState } from "react";
import { CheckIcon, RotateCcwIcon, SparklesIcon, Volume2Icon } from "lucide-react";
import { haptic } from "@/lib/haptics";
import { pronounceWord, VOCAB_STATUS_META } from "@/lib/dictionary";
import type { VocabStatus, VocabWord } from "@/lib/types";
import { Sheet } from "./Sheet";

const STATUS_ORDER: Record<VocabStatus, number> = {
  learning: 0,
  familiar: 1,
  mastered: 2,
};

function promoteStatus(status: VocabStatus): VocabStatus {
  if (status === "learning") return "familiar";
  return "mastered";
}

/**
 * Calm flashcard review deck for your saved vocabulary words.
 * Prioritizes words you're still learning; tap to reveal, then mark "Still learning" or "Got it".
 */
export function VocabReviewSheet({
  open,
  words,
  meId,
  bookTitleOf,
  dark,
  onStatusChange,
  onClose,
}: {
  open: boolean;
  words: readonly VocabWord[];
  meId: string;
  bookTitleOf: (w: VocabWord) => string | null;
  dark: boolean;
  onStatusChange: (word: VocabWord, next: VocabStatus) => Promise<void>;
  onClose: () => void;
}) {
  // Prioritize my words, ordered learning -> familiar -> mastered, capped to a cozy 12-card session
  const deck = useMemo(() => {
    const mine = words.filter((w) => w.reader_id === meId);
    const pool = mine.length > 0 ? mine : [...words];
    return [...pool]
      .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.created_at.localeCompare(a.created_at))
      .slice(0, 12);
  }, [words, meId]);

  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [gotCount, setGotCount] = useState(0);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setIndex(0);
    setRevealed(false);
    setGotCount(0);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const finished = index >= deck.length;
  const current = deck[index];

  const answer = async (knewIt: boolean) => {
    if (!current || busy) return;
    setBusy(true);
    try {
      const nextStatus: VocabStatus = knewIt ? promoteStatus(current.status) : "learning";
      if (knewIt) {
        haptic("success");
        setGotCount((c) => c + 1);
      } else {
        haptic("tick");
      }
      if (current.reader_id === meId && nextStatus !== current.status) {
        await onStatusChange(current, nextStatus);
      }
      setRevealed(false);
      setIndex((i) => i + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={handleClose}
      tone={dark ? "dark" : "light"}
      title={
        finished
          ? "Session complete"
          : `Word review · ${Math.min(index + 1, deck.length)} of ${deck.length}`
      }
    >
      {deck.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">Save a few words while reading to review them here.</p>
      ) : finished ? (
        <div className="space-y-4 py-3 text-center">
          <div className="mx-auto grid size-14 place-items-center rounded-full bg-lemon/25 text-lemon-deep">
            <SparklesIcon className="size-7" />
          </div>
          <div>
            <p className="font-serif text-xl font-semibold">Nice recall!</p>
            <p className="mt-1 text-sm text-muted tabular-nums">
              You knew {gotCount} of {deck.length} {deck.length === 1 ? "word" : "words"}.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                haptic("tick");
                reset();
              }}
              className="flex items-center justify-center gap-1.5 rounded-2xl bg-ink/5 py-3 text-sm font-medium active:scale-[0.98]"
            >
              <RotateCcwIcon className="size-4" /> Again
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="rounded-2xl bg-lemon py-3 text-sm font-semibold text-on-lemon active:scale-[0.98]"
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Progress bar */}
          <div className="h-1.5 overflow-hidden rounded-full bg-ink/10">
            <div
              className="h-full rounded-full bg-lemon transition-[width] duration-200"
              style={{ width: `${Math.round(((index + (revealed ? 0.5 : 0)) / deck.length) * 100)}%` }}
            />
          </div>

          {/* Flashcard */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!revealed) {
                haptic("tick");
                setRevealed(true);
              }
            }}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && !revealed) {
                e.preventDefault();
                haptic("tick");
                setRevealed(true);
              }
            }}
            className="min-h-[210px] cursor-pointer rounded-3xl border border-ink/10 p-5 text-left transition-transform duration-150 active:scale-[0.99]"
            style={{ background: dark ? "rgba(255,255,255,0.04)" : "rgba(46,42,31,0.03)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-2">
                  <p className="font-serif text-2xl font-semibold leading-snug break-words [overflow-wrap:anywhere]">
                    {current.word}
                  </p>
                  {current.phonetic && (
                    <span className="font-mono text-xs text-muted">{current.phonetic}</span>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {current.part_of_speech && (
                    <span className="rounded-full bg-lemon/25 px-2 py-0.5 text-[10.5px] font-semibold lowercase">
                      {current.part_of_speech}
                    </span>
                  )}
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                    style={{
                      background: VOCAB_STATUS_META[current.status].badgeBg,
                      color: dark ? "#f5e9c8" : VOCAB_STATUS_META[current.status].badgeText,
                    }}
                  >
                    <span
                      className="size-1.5 rounded-full"
                      style={{ background: VOCAB_STATUS_META[current.status].dot }}
                    />
                    {VOCAB_STATUS_META[current.status].label}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  haptic("tick");
                  pronounceWord(current.word, current.audio_url);
                }}
                aria-label={`Pronounce ${current.word}`}
                className="grid size-9 shrink-0 place-items-center rounded-full bg-ink/8 active:scale-90"
              >
                <Volume2Icon className="size-4" />
              </button>
            </div>

            {current.context && (
              <p className="mt-4 border-l-2 border-lemon-deep/60 pl-3 font-serif text-sm italic text-muted break-words [overflow-wrap:anywhere]">
                “{current.context}”
              </p>
            )}

            {revealed ? (
              <div className="fade-in mt-4 space-y-2 border-t border-ink/10 pt-3.5">
                <p className="text-[15px] leading-relaxed break-words [overflow-wrap:anywhere]">
                  {current.definition}
                </p>
                {current.example && (
                  <p className="font-serif text-xs italic text-muted">“{current.example}”</p>
                )}
                {bookTitleOf(current) && (
                  <p className="pt-1 text-[11px] text-muted">From {bookTitleOf(current)}</p>
                )}
              </div>
            ) : (
              <p className="mt-8 text-center text-xs font-medium text-muted">Tap card to reveal meaning</p>
            )}
          </div>

          {/* Actions */}
          {revealed ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void answer(false)}
                className="rounded-2xl bg-ink/8 py-3.5 text-sm font-medium transition-transform active:scale-[0.98] disabled:opacity-50"
              >
                Still learning
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void answer(true)}
                className="flex items-center justify-center gap-1.5 rounded-2xl bg-lemon py-3.5 text-sm font-semibold text-on-lemon transition-transform active:scale-[0.98] disabled:opacity-50"
              >
                <CheckIcon className="size-4" /> Got it
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                haptic("tick");
                setRevealed(true);
              }}
              className="w-full rounded-2xl bg-lemon py-3.5 text-sm font-semibold text-on-lemon transition-transform active:scale-[0.98]"
            >
              Show meaning
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}
