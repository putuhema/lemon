import { collapse, compare } from "foliate-js/epubcfi.js";
import type { BotMood } from "@/components/BotHead";
import { resolveHighlightColor } from "./notetaking";
import { SPOILER_SLACK } from "./readerStyle";
import type { Annotation, InkStroke, PageDoodle, StickyNote } from "./types";

// ---- Cached CFI helpers (avoids re-parsing EPUB CFIs hundreds of times per page turn) ----

const MAX_CFI_CACHE = 2000;
const startCollapseCache = new Map<string, string>();
const endCollapseCache = new Map<string, string>();

/** Memoized wrapper around foliate-js `collapse(cfi, toEnd)` with bounded memory. */
export function collapseCached(cfi: string, toEnd = false): string {
  const cache = toEnd ? endCollapseCache : startCollapseCache;
  const hit = cache.get(cfi);
  if (hit !== undefined) return hit;
  const out = collapse(cfi, toEnd);
  if (cache.size >= MAX_CFI_CACHE) cache.clear();
  cache.set(cfi, out);
  return out;
}

export type PageCfiRange = { start: string; end: string };

/** Precompute a page's start and end CFIs once per page turn. */
export function makePageRange(pageCfi?: string | null): PageCfiRange | null {
  if (!pageCfi) return null;
  try {
    return {
      start: collapseCached(pageCfi, false),
      end: collapseCached(pageCfi, true),
    };
  } catch {
    return null;
  }
}

/** Check whether a point/range CFI falls on the currently visible page range. */
export function isCfiInPageRange(cfi: string | null | undefined, range: PageCfiRange | null): boolean {
  if (!cfi || !range) return false;
  try {
    const at = collapseCached(cfi, false);
    return compare(at, range.start) >= 0 && compare(at, range.end) <= 0;
  } catch {
    return false;
  }
}

/** Single-pass split of page doodles into mine vs partner strokes. */
export function splitPageDoodles(
  doodles: readonly PageDoodle[],
  meId: string | undefined,
  range: PageCfiRange | null,
): { mine: InkStroke[]; partner: InkStroke[] } {
  const mine: InkStroke[] = [];
  const partner: InkStroke[] = [];
  if (!range || !meId || doodles.length === 0) return { mine, partner };
  for (let i = 0; i < doodles.length; i++) {
    const d = doodles[i];
    if (!d.cfi || d.strokes.length === 0) continue;
    if (!isCfiInPageRange(d.cfi, range)) continue;
    const target = d.reader_id === meId ? mine : partner;
    for (let j = 0; j < d.strokes.length; j++) target.push(d.strokes[j]);
  }
  return { mine, partner };
}

// ---- Reading milestones, partner catch-up & pace estimation ----

export type ReadingMilestone = 25 | 50 | 75;
const MILESTONES: readonly ReadingMilestone[] = [25, 50, 75];

/**
 * Detect whether a genuine forward page turn (not a big jump/slider seek)
 * crossed a 25%, 50%, or 75% reading milestone not yet celebrated this session.
 */
export function detectMilestone(
  prevFraction: number | null,
  nextFraction: number,
  alreadyHit: ReadonlySet<ReadingMilestone>,
): ReadingMilestone | null {
  if (prevFraction === null) return null;
  const delta = nextFraction - prevFraction;
  if (delta <= 0 || delta >= 0.025) return null;
  for (const m of MILESTONES) {
    if (alreadyHit.has(m)) continue;
    const threshold = m / 100;
    if (prevFraction < threshold && nextFraction >= threshold) return m;
  }
  return null;
}

export function milestoneInfo(m: ReadingMilestone): { title: string; subtitle: string; badge: string; mood: BotMood } {
  switch (m) {
    case 25:
      return { title: "Quarter way in!", subtitle: "25% · Nice rhythm", badge: "25% 🍋", mood: "happy" };
    case 50:
      return { title: "Halfway there!", subtitle: "50% · Right at the heart of it", badge: "50% 🌿", mood: "love" };
    case 75:
      return { title: "Home stretch!", subtitle: "75% · Final quarter ahead", badge: "75% ✨", mood: "happy" };
  }
}

/**
 * True when a genuine forward reading turn crosses (or lands right on)
 * the partner's position in the book.
 */
export function didCatchUpToPartner(
  prevFraction: number | null,
  nextFraction: number,
  partnerFraction: number | null | undefined,
): boolean {
  if (prevFraction === null || partnerFraction == null) return false;
  if (partnerFraction <= 0.01 || partnerFraction >= 0.995) return false;
  const delta = nextFraction - prevFraction;
  if (delta <= 0 || delta >= 0.025) return false;
  return prevFraction < partnerFraction && nextFraction >= partnerFraction;
}

/** Smooth reading pace (seconds per page) with EWMA, ignoring idle breaks or rapid flipping. */
export function updateReadingPace(prevSecPerPage: number | null, elapsedSec: number): number | null {
  if (!Number.isFinite(elapsedSec) || elapsedSec < 4 || elapsedSec > 90) return prevSecPerPage;
  if (prevSecPerPage === null) return elapsedSec;
  return prevSecPerPage * 0.72 + elapsedSec * 0.28;
}

/** Format estimated remaining minutes into a cozy compact string. */
export function formatMinutesLeft(minutes: number | null | undefined): string | null {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return null;
  if (minutes < 1) return "< 1m left";
  const rounded = Math.round(minutes);
  if (rounded < 60) return `~${rounded}m left`;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m === 0 ? `~${h}h left` : `~${h}h ${m}m left`;
}

// ---- Progress bar treasure map markers (spoiler-safe!) ----

export type TrackMarker = {
  key: string;
  fraction: number;
  color: string;
  locked: boolean;
  kind: "highlight" | "sticky";
};

/**
 * Build deduplicated timeline dots for the reader scrubber:
 * - Unlocked highlights & stickies show in their author/highlight color.
 * - Partner notes beyond `seenUpTo + SPOILER_SLACK` appear only as spoiler-free locked sparkles.
 */
export function buildTrackMarkers(
  anns: readonly Pick<Annotation, "id" | "reader_id" | "fraction" | "color">[],
  stickies: readonly Pick<StickyNote, "id" | "reader_id" | "fraction">[],
  meId: string | undefined,
  seenUpTo: number,
  colorOf: (readerId: string) => string,
  maxMarkers = 48,
): TrackMarker[] {
  const buckets = new Map<string, TrackMarker>();
  // Quantize to ~1.2% buckets so nearby marks don't stack into mud
  const bucketOf = (f: number) => Math.round(Math.min(1, Math.max(0, f)) * 80);

  for (let i = 0; i < anns.length; i++) {
    const a = anns[i];
    const locked = a.reader_id !== meId && a.fraction > seenUpTo + SPOILER_SLACK;
    const b = bucketOf(a.fraction);
    const k = `${locked ? "L" : "U"}:${b}`;
    if (!buckets.has(k)) {
      buckets.set(k, {
        key: `a-${a.id}`,
        fraction: Math.min(1, Math.max(0, a.fraction)),
        color: locked ? "#E0AD00" : resolveHighlightColor(a.color, colorOf(a.reader_id)),
        locked,
        kind: "highlight",
      });
    }
  }

  for (let i = 0; i < stickies.length; i++) {
    const s = stickies[i];
    const locked = s.reader_id !== meId && s.fraction > seenUpTo + SPOILER_SLACK;
    const b = bucketOf(s.fraction);
    const k = `${locked ? "L" : "U"}:${b}`;
    if (!buckets.has(k)) {
      buckets.set(k, {
        key: `s-${s.id}`,
        fraction: Math.min(1, Math.max(0, s.fraction)),
        color: locked ? "#E0AD00" : colorOf(s.reader_id),
        locked,
        kind: "sticky",
      });
    }
  }

  const out = [...buckets.values()].sort((a, b) => a.fraction - b.fraction);
  if (out.length <= maxMarkers) return out;
  // Evenly sample if a heavily annotated book exceeds maxMarkers
  const step = out.length / maxMarkers;
  const sampled: TrackMarker[] = [];
  for (let i = 0; i < maxMarkers; i++) sampled.push(out[Math.floor(i * step)]);
  return sampled;
}

/** True when keyboard shortcuts should yield to text editing inputs. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** Live reading quick reaction emojis (cozy + expressive). */
export const LIVE_REACTIONS = ["💛", "😂", "😱", "😭", "🔥", "🍋"] as const;

export function moodForReaction(emoji: string): BotMood {
  if (emoji === "💛" || emoji === "🥹" || emoji === "😭") return "love";
  if (emoji === "😱") return "waiting";
  return "happy";
}
