"use client";

import { memo } from "react";
import { BookmarkIcon, LockIcon, StickyNoteIcon, XIcon } from "lucide-react";
import { BotHead } from "./BotHead";
import type { MemoryAnchor } from "@/lib/readingRitual";

/**
 * Gentle "Previously in this book…" re-entry card shown when returning after hours or days away.
 * Immediately reconnects you to your chapter, your last note/quote, and any waiting partner surprises.
 */
export const PreviouslyCard = memo(function PreviouslyCard({
  open,
  chapter,
  chapterTimeLabel,
  greeting,
  anchor,
  waitingCount,
  partnerName,
  meColor,
  glassClass,
  fg,
  muted,
  onDismiss,
}: {
  open: boolean;
  chapter: string | null;
  chapterTimeLabel: string | null;
  greeting: string;
  anchor: MemoryAnchor | null;
  waitingCount: number;
  partnerName?: string;
  meColor: string;
  glassClass: string;
  fg: string;
  muted: string;
  onDismiss: () => void;
}) {
  if (!open) return null;

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[calc(env(safe-area-inset-bottom)+14px)]"
      role="dialog"
      aria-label="Previously in this book"
    >
      <div
        className={`sheet-in pointer-events-auto w-full max-w-md rounded-[28px] p-4 ${glassClass}`}
        style={{ color: fg }}
      >
        <div className="flex items-start gap-3">
          <BotHead color={meColor} size={44} mood="happy" />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold tracking-wide uppercase" style={{ color: muted }}>
              Welcome back
            </p>
            <p className="mt-0.5 truncate font-serif text-[16px] font-semibold leading-snug">
              {chapter ?? "Right where you paused"}
              {chapterTimeLabel ? (
                <span className="ml-1.5 font-sans text-xs font-normal tabular-nums" style={{ color: muted }}>
                  · {chapterTimeLabel}
                </span>
              ) : null}
            </p>
            <p className="mt-0.5 text-xs" style={{ color: muted }}>
              {greeting}
            </p>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss refresher"
            className="-mt-1 -mr-1 grid size-8 shrink-0 place-items-center rounded-full opacity-60 transition-transform duration-150 active:scale-90"
          >
            <XIcon className="size-4" />
          </button>
        </div>

        {anchor && (
          <div
            className="mt-3 rounded-2xl px-3 py-2.5"
            style={{ background: "rgba(127,127,127,0.1)" }}
          >
            <p className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: muted }}>
              {anchor.kind === "bookmark" ? (
                <BookmarkIcon className="size-3 shrink-0" />
              ) : anchor.kind === "sticky" ? (
                <StickyNoteIcon className="size-3 shrink-0" />
              ) : null}
              <span>
                {anchor.kind === "highlight"
                  ? "Last line you saved"
                  : anchor.kind === "sticky"
                    ? "Your last sticky note"
                    : "Your last bookmark"}
                {anchor.emoji ? ` ${anchor.emoji}` : ""}
              </span>
            </p>
            <p className="mt-1 line-clamp-2 font-serif text-[14px] italic leading-snug break-words [overflow-wrap:anywhere]">
              {anchor.kind === "highlight" ? `“${anchor.text}”` : anchor.text}
            </p>
            {anchor.note && (
              <p className="mt-1 line-clamp-2 text-xs leading-snug opacity-80 break-words [overflow-wrap:anywhere]">
                {anchor.note}
              </p>
            )}
          </div>
        )}

        <div className="mt-3 flex items-center justify-between gap-2">
          {waitingCount > 0 ? (
            <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
              <LockIcon className="size-3.5 shrink-0 text-lemon-deep" />
              <span className="truncate">
                {waitingCount} {waitingCount === 1 ? "note" : "notes"} from {partnerName} ahead
              </span>
            </p>
          ) : (
            <span className="text-xs" style={{ color: muted }}>
              Turn a page whenever you’re ready
            </span>
          )}
          <button
            type="button"
            onClick={onDismiss}
            className="shrink-0 rounded-full bg-lemon px-4 py-2 text-xs font-semibold text-on-lemon transition-transform duration-150 active:scale-95"
          >
            Read on
          </button>
        </div>
      </div>
    </div>
  );
});
