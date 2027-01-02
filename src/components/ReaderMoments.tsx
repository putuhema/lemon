"use client";

import Link from "next/link";
import { memo } from "react";
import { SparklesIcon, XIcon } from "lucide-react";
import { BotHead } from "@/components/BotHead";
import { haptic } from "@/lib/haptics";
import { LIVE_REACTIONS } from "@/lib/readerFun";
import type { Book, Reader } from "@/lib/types";

export type SparkItem = {
  id: string;
  emoji: string;
  side: "left" | "right";
  drift: number;
};

/** GPU-only rising emoji sparks along the page margin when tossing live reactions. */
export const ReactionBurstLayer = memo(function ReactionBurstLayer({
  sparks,
}: {
  sparks: readonly SparkItem[];
}) {
  if (sparks.length === 0) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      {sparks.map((s) => (
        <span
          key={s.id}
          className="spark-rise absolute bottom-20 text-2xl select-none"
          style={{
            [s.side]: `${18 + s.drift}px`,
          }}
        >
          {s.emoji}
        </span>
      ))}
    </div>
  );
});

export type ChapterBannerData = {
  key: number;
  eyebrow: string;
  title: string;
  meta?: string;
};

/** Brief, serene pill that appears when entering a new chapter or hitting a reading milestone. */
export const ChapterBanner = memo(function ChapterBanner({
  banner,
  glassClass,
  fg,
  muted,
}: {
  banner: ChapterBannerData | null;
  glassClass: string;
  fg: string;
  muted: string;
}) {
  if (!banner) return null;
  return (
    <div
      key={banner.key}
      aria-live="polite"
      className="pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4"
      style={{ top: "calc(env(safe-area-inset-top) + 14px)" }}
    >
      <div
        className={`chapter-banner-in flex max-w-xs items-center gap-2.5 rounded-full px-4 py-2 ${glassClass}`}
        style={{ color: fg }}
      >
        <SparklesIcon className="size-3.5 shrink-0 text-lemon-deep" />
        <div className="min-w-0 leading-tight">
          <p className="truncate text-[10px] font-semibold tracking-wide uppercase" style={{ color: muted }}>
            {banner.eyebrow}
          </p>
          <p className="truncate font-serif text-[13px] font-semibold">
            {banner.title}
            {banner.meta ? (
              <span className="ml-1.5 font-sans text-[11px] font-normal tabular-nums" style={{ color: muted }}>
                · {banner.meta}
              </span>
            ) : null}
          </p>
        </div>
      </div>
    </div>
  );
});

/** Compact live reaction strip for sending emoji sparks to your partner mid-read. */
export const QuickReactStrip = memo(function QuickReactStrip({
  onReact,
  label,
}: {
  onReact: (emoji: string) => void;
  label?: string;
}) {
  return (
    <div>
      {label && <p className="mb-1.5 text-xs font-medium opacity-65">{label}</p>}
      <div className="flex items-center justify-between gap-1 rounded-2xl p-1" style={{ background: "rgba(127,127,127,0.1)" }}>
        {LIVE_REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={`Send ${emoji} reaction`}
            onClick={() => {
              haptic("tap");
              onReact(emoji);
            }}
            className="grid size-10 place-items-center rounded-full text-xl transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-90 [@media(hover:hover)_and_(pointer:fine)]:hover:scale-110"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
});

const CONFETTI_PETALS = [
  { left: "12%", delay: "0ms", color: "#F5CB2E", rot: "-18deg" },
  { left: "24%", delay: "90ms", color: "#8BB565", rot: "22deg" },
  { left: "36%", delay: "40ms", color: "#FF6F91", rot: "-12deg" },
  { left: "50%", delay: "120ms", color: "#F5CB2E", rot: "14deg" },
  { left: "64%", delay: "60ms", color: "#7CC5F0", rot: "-24deg" },
  { left: "76%", delay: "140ms", color: "#F5CB2E", rot: "18deg" },
  { left: "88%", delay: "30ms", color: "#8BB565", rot: "-10deg" },
] as const;

/** Celebratory keepsake card shown when you reach the end of a book. */
export const BookFinishedCard = memo(function BookFinishedCard({
  open,
  book,
  me,
  partner,
  stats,
  dark,
  onClose,
}: {
  open: boolean;
  book: Book | null;
  me: Reader;
  partner?: Reader | null;
  stats: { sessionPages: number; highlights: number; stickies: number };
  dark: boolean;
  onClose: () => void;
}) {
  if (!open || !book) return null;
  return (
    <div
      className="fade-in fixed inset-0 z-50 grid place-items-center p-4"
      style={{ background: dark ? "rgba(18,16,12,0.72)" : "rgba(255,248,225,0.78)", backdropFilter: "blur(6px)" }}
      role="dialog"
      aria-modal="true"
      aria-label="You finished the book"
    >
      {/* Gentle lemon petal confetti */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        {CONFETTI_PETALS.map((p, i) => (
          <span
            key={i}
            className="confetti-fall absolute top-0 block h-2.5 w-4 rounded-full"
            style={{
              left: p.left,
              background: p.color,
              animationDelay: p.delay,
              transform: `rotate(${p.rot})`,
            }}
          />
        ))}
      </div>

      <div
        className={`celebration-pop relative w-full max-w-sm rounded-[32px] border p-6 text-center shadow-xl ${
          dark ? "border-white/10 bg-[#26231c] text-[#eee6d3]" : "border-ink/10 bg-paper text-ink"
        }`}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute top-3.5 right-3.5 grid size-9 place-items-center rounded-full opacity-60 transition-transform duration-150 active:scale-90"
        >
          <XIcon className="size-4.5" />
        </button>

        <div className="mx-auto flex items-end justify-center gap-3 pt-1">
          <BotHead color={me.color} size={62} mood="happy" bob />
          {partner && <BotHead color={partner.color} size={56} mood="love" bob />}
        </div>

        <p className="mt-3 text-xs font-semibold tracking-wide text-lemon-deep uppercase">
          Final page turned
        </p>
        <h2 className="mt-1 font-serif text-xl font-semibold leading-snug break-words [overflow-wrap:anywhere]">
          You finished “{book.title}”
        </h2>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl py-2.5" style={{ background: "rgba(127,127,127,0.1)" }}>
            <p className="font-serif text-lg font-semibold tabular-nums">{stats.highlights}</p>
            <p className="text-[11px] opacity-65">Highlights</p>
          </div>
          <div className="rounded-2xl py-2.5" style={{ background: "rgba(127,127,127,0.1)" }}>
            <p className="font-serif text-lg font-semibold tabular-nums">{stats.stickies}</p>
            <p className="text-[11px] opacity-65">Stickies</p>
          </div>
          <div className="rounded-2xl py-2.5" style={{ background: "rgba(127,127,127,0.1)" }}>
            <p className="font-serif text-lg font-semibold tabular-nums">{Math.max(1, stats.sessionPages)}</p>
            <p className="text-[11px] opacity-65">Pages today</p>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2">
          <Link
            href={`/book?b=${book.id}`}
            onClick={() => haptic("success")}
            className="w-full rounded-full bg-lemon py-3 text-sm font-semibold text-on-lemon transition-[transform,filter] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
          >
            Open {partner ? "Our Book" : "Book"} keepsake
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-full py-2.5 text-xs font-medium opacity-70 transition-transform duration-150 active:scale-[0.97]"
          >
            Stay on the page
          </button>
        </div>
      </div>
    </div>
  );
});
