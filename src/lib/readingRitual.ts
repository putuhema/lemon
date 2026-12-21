import { localDay } from "./streakCore";
import { SPOILER_SLACK } from "./readerStyle";

export type RitualGoal =
  | { kind: "minutes"; minutes: 5 | 10 | 15 }
  | { kind: "chapter" };

export type TodayRitual = {
  day: string;
  activeSeconds: number;
  chaptersCompleted: number;
};

export type RitualProgress = {
  fraction: number;
  done: boolean;
  label: string;
  shortLabel: string;
};

export const RITUAL_OPTIONS: ReadonlyArray<{ id: string; label: string; sublabel: string; goal: RitualGoal }> = [
  { id: "m5", label: "5 min", sublabel: "Light & easy", goal: { kind: "minutes", minutes: 5 } },
  { id: "m10", label: "10 min", sublabel: "Cozy daily", goal: { kind: "minutes", minutes: 10 } },
  { id: "m15", label: "15 min", sublabel: "Deep unwind", goal: { kind: "minutes", minutes: 15 } },
  { id: "ch1", label: "1 chapter", sublabel: "Story-paced", goal: { kind: "chapter" } },
];

export const DEFAULT_RITUAL_GOAL: RitualGoal = { kind: "minutes", minutes: 10 };

const GOAL_KEY = "lemon-ritual-goal-v1";
const TODAY_KEY = "lemon-ritual-today-v1";
const LAST_OPEN_KEY = "lemon-book-last-open-v1";

/** Absence threshold (4 hours) before showing the "Previously in this book" refresher. */
export const RECAP_GAP_MS = 4 * 60 * 60 * 1000;

export function ritualGoalId(goal: RitualGoal): string {
  return goal.kind === "chapter" ? "ch1" : `m${goal.minutes}`;
}

export function loadRitualGoal(): RitualGoal {
  if (typeof window === "undefined") return DEFAULT_RITUAL_GOAL;
  try {
    const raw = localStorage.getItem(GOAL_KEY);
    if (!raw) return DEFAULT_RITUAL_GOAL;
    const p = JSON.parse(raw) as Partial<RitualGoal>;
    if (p.kind === "chapter") return { kind: "chapter" };
    if (p.kind === "minutes" && (p.minutes === 5 || p.minutes === 10 || p.minutes === 15)) {
      return { kind: "minutes", minutes: p.minutes };
    }
    return DEFAULT_RITUAL_GOAL;
  } catch {
    return DEFAULT_RITUAL_GOAL;
  }
}

export function saveRitualGoal(goal: RitualGoal) {
  try {
    localStorage.setItem(GOAL_KEY, JSON.stringify(goal));
  } catch {}
}

export function loadTodayRitual(day: string = localDay()): TodayRitual {
  const empty: TodayRitual = { day, activeSeconds: 0, chaptersCompleted: 0 };
  if (typeof window === "undefined") return empty;
  try {
    const raw = localStorage.getItem(TODAY_KEY);
    if (!raw) return empty;
    const p = JSON.parse(raw) as Partial<TodayRitual>;
    if (p.day !== day) return empty;
    return {
      day,
      activeSeconds: typeof p.activeSeconds === "number" && Number.isFinite(p.activeSeconds) && p.activeSeconds >= 0 ? p.activeSeconds : 0,
      chaptersCompleted:
        typeof p.chaptersCompleted === "number" && Number.isFinite(p.chaptersCompleted) && p.chaptersCompleted >= 0
          ? Math.floor(p.chaptersCompleted)
          : 0,
    };
  } catch {
    return empty;
  }
}

function writeTodayRitual(next: TodayRitual) {
  try {
    localStorage.setItem(TODAY_KEY, JSON.stringify(next));
  } catch {}
}

export function recordRitualSeconds(deltaSec: number, day: string = localDay()): TodayRitual {
  const cur = loadTodayRitual(day);
  if (!Number.isFinite(deltaSec) || deltaSec <= 0) return cur;
  const next: TodayRitual = {
    ...cur,
    activeSeconds: cur.activeSeconds + Math.min(deltaSec, 120),
  };
  writeTodayRitual(next);
  return next;
}

export function recordRitualChapter(day: string = localDay()): TodayRitual {
  const cur = loadTodayRitual(day);
  const next: TodayRitual = {
    ...cur,
    chaptersCompleted: cur.chaptersCompleted + 1,
  };
  writeTodayRitual(next);
  return next;
}

export function getBookLastOpened(bookId: string): number | null {
  if (typeof window === "undefined" || !bookId) return null;
  try {
    const map = JSON.parse(localStorage.getItem(LAST_OPEN_KEY) ?? "{}") as Record<string, number>;
    const v = map[bookId];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export function markBookOpened(bookId: string, nowMs: number = Date.now()) {
  if (typeof window === "undefined" || !bookId) return;
  try {
    const map = JSON.parse(localStorage.getItem(LAST_OPEN_KEY) ?? "{}") as Record<string, number>;
    map[bookId] = nowMs;
    localStorage.setItem(LAST_OPEN_KEY, JSON.stringify(map));
  } catch {}
}

/** Whether it's evening (6pm–4am) so copy gently says "tonight" vs "today". */
export function dayPeriodWord(date: Date = new Date()): "tonight" | "today" {
  const h = date.getHours();
  return h >= 18 || h < 4 ? "tonight" : "today";
}

/** Compute calm, human-friendly progress toward the user's personal daily reading rhythm. */
export function computeRitualProgress(
  goal: RitualGoal,
  today: Pick<TodayRitual, "activeSeconds" | "chaptersCompleted">,
  period: "tonight" | "today" = "today",
): RitualProgress {
  if (goal.kind === "chapter") {
    const done = today.chaptersCompleted >= 1;
    return {
      fraction: done ? 1 : 0,
      done,
      label: done
        ? today.chaptersCompleted > 1
          ? `${today.chaptersCompleted} chapters ${period} ✨`
          : `1 chapter ${period} ✨`
        : `0 / 1 chapter ${period}`,
      shortLabel: done ? `${today.chaptersCompleted} ch ✓` : "0/1 ch",
    };
  }
  const targetSec = goal.minutes * 60;
  const clamped = Math.max(0, today.activeSeconds);
  const fraction = Math.min(1, clamped / targetSec);
  const minsDone = Math.floor(clamped / 60);
  const done = clamped >= targetSec;
  return {
    fraction,
    done,
    label: done
      ? `${minsDone}m ${period} · rhythm met ✨`
      : minsDone === 0 && clamped > 0
        ? `< 1m / ${goal.minutes}m ${period}`
        : `${minsDone}m / ${goal.minutes}m ${period}`,
    shortLabel: done ? `${minsDone}m ✓` : `${minsDone}/${goal.minutes}m`,
  };
}

/** Show the "Previously in this book…" refresher when returning after a meaningful pause mid-book. */
export function shouldShowRecap(
  lastVisitedMs: number | null,
  nowMs: number,
  fraction: number,
  gapMs: number = RECAP_GAP_MS,
): boolean {
  if (lastVisitedMs === null || !Number.isFinite(lastVisitedMs)) return false;
  if (fraction < 0.01 || fraction >= 0.99) return false;
  return nowMs - lastVisitedMs >= gapMs;
}

/** Warm, zero-guilt welcome copy based on how long it's been since you last read. */
export function formatAbsenceGreeting(gapMs: number | null, goal: RitualGoal): string {
  const goalPhrase = goal.kind === "chapter" ? "one chapter" : `${goal.minutes} min`;
  if (gapMs === null || gapMs < RECAP_GAP_MS) return "Pick up right where you left off";
  const hours = gapMs / (60 * 60 * 1000);
  if (hours >= 72) return `Missed this story? Even ${goalPhrase} is plenty.`;
  if (hours >= 24) return `Welcome back · ${goalPhrase} is plenty tonight.`;
  return "Ready for a quiet moment with this chapter?";
}

export type WaitingPartnerNotes = {
  count: number;
  nearestFraction: number | null;
  nearestDelta: number | null;
};

/**
 * Count spoiler-locked partner highlights and sticky notes ahead of your current position.
 * Never reveals any text—only the curiosity of knowing something is waiting ahead.
 */
export function countWaitingPartnerNotes(
  anns: ReadonlyArray<{ reader_id: string; fraction: number }>,
  stickies: ReadonlyArray<{ reader_id: string; fraction: number }>,
  meId: string | undefined,
  seenUpTo: number,
  slack: number = SPOILER_SLACK,
): WaitingPartnerNotes {
  if (!meId) return { count: 0, nearestFraction: null, nearestDelta: null };
  let count = 0;
  let nearest: number | null = null;
  const threshold = seenUpTo + slack;

  for (let i = 0; i < anns.length; i++) {
    const a = anns[i];
    if (a.reader_id === meId || a.fraction <= threshold) continue;
    count++;
    if (nearest === null || a.fraction < nearest) nearest = a.fraction;
  }
  for (let i = 0; i < stickies.length; i++) {
    const s = stickies[i];
    if (s.reader_id === meId || s.fraction <= threshold) continue;
    count++;
    if (nearest === null || s.fraction < nearest) nearest = s.fraction;
  }

  return {
    count,
    nearestFraction: nearest,
    nearestDelta: nearest !== null ? Math.max(0, nearest - seenUpTo) : null,
  };
}

export type MemoryAnchor = {
  kind: "highlight" | "sticky" | "bookmark";
  text: string;
  note?: string | null;
  chapter?: string | null;
  emoji?: string | null;
};

/**
 * Pick the most helpful recent memory anchor from this book so returning after days away
 * immediately reconnects you to the story.
 */
export function pickMemoryAnchor(
  anns: ReadonlyArray<{
    reader_id: string;
    quote: string;
    note: string | null;
    emoji: string | null;
    chapter: string | null;
    created_at: string;
  }>,
  stickies: ReadonlyArray<{
    reader_id: string;
    body: string;
    emoji: string | null;
    updated_at: string;
  }>,
  bookmarks: ReadonlyArray<{
    excerpt: string | null;
    chapter: string | null;
    created_at: string;
  }>,
  meId: string | undefined,
): MemoryAnchor | null {
  type Candidate = { at: string; anchor: MemoryAnchor };
  const candidates: Candidate[] = [];

  // Prefer the reader's own most recent note/highlight, falling back to any visible highlight
  for (let i = 0; i < anns.length; i++) {
    const a = anns[i];
    if (meId && a.reader_id !== meId) continue;
    if (!a.quote.trim()) continue;
    candidates.push({
      at: a.created_at,
      anchor: {
        kind: "highlight",
        text: a.quote.trim(),
        note: a.note,
        chapter: a.chapter,
        emoji: a.emoji,
      },
    });
  }

  for (let i = 0; i < stickies.length; i++) {
    const s = stickies[i];
    if (meId && s.reader_id !== meId) continue;
    const clean = s.body.replace(/^\s*-\s*\[[ xX]\]\s*/gm, "").trim();
    if (!clean) continue;
    candidates.push({
      at: s.updated_at,
      anchor: {
        kind: "sticky",
        text: clean,
        emoji: s.emoji,
      },
    });
  }

  for (let i = 0; i < bookmarks.length; i++) {
    const b = bookmarks[i];
    if (!b.excerpt?.trim()) continue;
    candidates.push({
      at: b.created_at,
      anchor: {
        kind: "bookmark",
        text: b.excerpt.trim(),
        chapter: b.chapter,
      },
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => (b.at > a.at ? 1 : b.at < a.at ? -1 : 0));
  return candidates[0].anchor;
}

/**
 * Pick the single warmest 1-line comeback hook for the Home card:
 * prioritizes waiting partner notes nearby, then warm return greeting, then daily rhythm.
 */
export function describeComebackHook({
  waitingCount,
  nearestDelta,
  gapMs,
  goal,
  ritualDone,
  partnerName,
}: {
  waitingCount: number;
  nearestDelta: number | null;
  gapMs: number | null;
  goal: RitualGoal;
  ritualDone: boolean;
  partnerName?: string;
}): { text: string; tone: "partner" | "warm" | "done" } {
  if (waitingCount > 0 && partnerName) {
    const close = nearestDelta !== null && nearestDelta <= 0.04;
    if (close) {
      return {
        tone: "partner",
        text:
          waitingCount === 1
            ? `${partnerName} left a note just ahead of your page 🔒`
            : `${partnerName} left ${waitingCount} notes ahead — one is right around the corner 🔒`,
      };
    }
    return {
      tone: "partner",
      text: `${partnerName} left ${waitingCount} ${waitingCount === 1 ? "note" : "notes"} ahead to unlock 🔒`,
    };
  }
  if (ritualDone) {
    return { tone: "done", text: "Today’s rhythm is met — read on whenever it feels good ✨" };
  }
  return { tone: "warm", text: formatAbsenceGreeting(gapMs, goal) };
}
