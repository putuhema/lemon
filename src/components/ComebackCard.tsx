"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BookOpenTextIcon, LockIcon, SlidersHorizontalIcon } from "lucide-react";
import { useLemon } from "@/lib/lemon";
import { BUCKET, supabase } from "@/lib/supabase";
import { cachedBookFile } from "@/lib/bookCache";
import { pct } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { isOffline } from "@/lib/offline";
import { loadStickyNotes } from "@/lib/notesStore";
import {
  computeRitualProgress,
  countWaitingPartnerNotes,
  dayPeriodWord,
  describeComebackHook,
  getBookLastOpened,
  loadRitualGoal,
  loadTodayRitual,
  saveRitualGoal,
  type RitualGoal,
  type TodayRitual,
  type WaitingPartnerNotes,
} from "@/lib/readingRitual";
import type { Book, Progress } from "@/lib/types";
import { BotHead } from "./BotHead";
import { RitualPicker, RitualRing } from "./RitualRing";
import { Sheet } from "./Sheet";

type ResumeState = {
  book: Book;
  mine: Progress;
  theirs: Progress | null;
  cover?: string;
  waiting: WaitingPartnerNotes;
  gapMs: number | null;
};

/**
 * Warm "Pick up where you left off" hero card on Home:
 * surfaces your current book, soft daily reading rhythm ring, and zero-spoiler partner notes waiting ahead.
 */
export function ComebackCard() {
  const { me, partner } = useLemon();
  const [state, setState] = useState<ResumeState | null | undefined>(undefined);
  const [goal, setGoal] = useState<RitualGoal>(() => loadRitualGoal());
  const [today, setToday] = useState<TodayRitual>(() => loadTodayRitual());
  const [ritualSheet, setRitualSheet] = useState(false);

  const refreshRitual = useCallback(() => {
    setGoal(loadRitualGoal());
    setToday(loadTodayRitual());
  }, []);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible") refreshRitual();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", refreshRitual);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", refreshRitual);
    };
  }, [refreshRitual]);

  useEffect(() => {
    if (!me) return;
    let cancelled = false;

    (async () => {
      const { data: progRows } = await supabase
        .from("progress")
        .select("*")
        .eq("reader_id", me.id)
        .is("finished_at", null)
        .order("updated_at", { ascending: false })
        .limit(1);

      const mine = (progRows?.[0] as Progress | undefined) ?? null;
      if (!mine) {
        if (!cancelled) setState(null);
        return;
      }

      const [bookRes, partnerProgRes, annsRes, stickies] = await Promise.all([
        supabase.from("books").select("*").eq("id", mine.book_id).maybeSingle(),
        partner
          ? supabase
              .from("progress")
              .select("*")
              .eq("book_id", mine.book_id)
              .eq("reader_id", partner.id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        supabase
          .from("annotations")
          .select("reader_id,fraction")
          .eq("book_id", mine.book_id),
        loadStickyNotes({ bookId: mine.book_id }).catch(() => []),
      ]);

      const book = bookRes.data as Book | null;
      if (!book || cancelled) {
        if (!cancelled) setState(null);
        return;
      }

      // Show cached cover immediately if available
      let cover: string | undefined;
      try {
        const cachedCovers = JSON.parse(localStorage.getItem("lemon-covers") ?? "{}") as Record<string, string>;
        if (book.cover_path && cachedCovers[book.cover_path]) cover = cachedCovers[book.cover_path];
      } catch {}

      const seenUpTo = Math.max(mine.max_fraction ?? 0, mine.fraction ?? 0);
      const waiting = countWaitingPartnerNotes(
        (annsRes.data ?? []) as Array<{ reader_id: string; fraction: number }>,
        stickies,
        me.id,
        seenUpTo,
      );

      const lastLocal = getBookLastOpened(book.id);
      const lastRemote = mine.updated_at ? new Date(mine.updated_at).getTime() : null;
      const lastVisited = lastLocal && lastRemote ? Math.max(lastLocal, lastRemote) : (lastLocal ?? lastRemote);
      const gapMs = lastVisited ? Math.max(0, Date.now() - lastVisited) : null;

      if (!cancelled) {
        setState({
          book,
          mine,
          theirs: (partnerProgRes.data as Progress | null) ?? null,
          cover,
          waiting,
          gapMs,
        });
      }

      // Refresh signed cover URL in background if missing
      if (!cover && book.cover_path && !isOffline()) {
        const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrl(book.cover_path, 60 * 60 * 24);
        if (signed?.signedUrl && !cancelled) {
          setState((prev) => (prev && prev.book.id === book.id ? { ...prev, cover: signed.signedUrl } : prev));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [me, partner]);

  if (!me) return null;
  if (state === undefined) return <div className="h-[152px] animate-pulse rounded-3xl bg-ink/5" />;

  const period = dayPeriodWord();
  const ritual = computeRitualProgress(goal, today, period);

  const changeGoal = (next: RitualGoal) => {
    saveRitualGoal(next);
    setGoal(next);
  };

  if (state === null) {
    return (
      <>
        <section className="rounded-3xl bg-paper p-4 ring-1 ring-ink/5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <BotHead color={me.color} size={42} mood="idle" />
              <div className="min-w-0">
                <p className="font-serif text-[16px] font-semibold leading-snug">Ready for a good story?</p>
                <p className="mt-0.5 text-xs text-muted">Open a book from your shelf to start your rhythm.</p>
              </div>
            </div>
            <Link
              href="/reading"
              onClick={() => haptic("tap")}
              className="shrink-0 rounded-full bg-lemon px-4 py-2 text-xs font-semibold text-on-lemon transition-transform duration-150 active:scale-95"
            >
              Shelf
            </Link>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-ink/5 pt-2.5">
            <button
              type="button"
              onClick={() => {
                haptic("tick");
                setRitualSheet(true);
              }}
              className="flex items-center gap-2 rounded-full py-0.5 text-xs text-muted transition-transform duration-150 active:scale-95"
            >
              <RitualRing fraction={ritual.fraction} done={ritual.done} size={20} strokeWidth={2.5} />
              <span>{ritual.label}</span>
              <SlidersHorizontalIcon className="size-3 opacity-60" />
            </button>
          </div>
        </section>

        <Sheet open={ritualSheet} onClose={() => setRitualSheet(false)} title="Daily reading rhythm">
          <p className="mb-3.5 text-sm text-muted">
            Pick a gentle pace that makes returning feel easy. No guilt, just a calm daily ring.
          </p>
          <RitualPicker goal={goal} onChange={changeGoal} />
        </Sheet>
      </>
    );
  }

  const { book, mine, theirs, cover, waiting, gapMs } = state;

  const hook = describeComebackHook({
    waitingCount: waiting.count,
    nearestDelta: waiting.nearestDelta,
    gapMs,
    goal,
    ritualDone: ritual.done,
    partnerName: partner?.name,
  });

  const prewarm = () => {
    void cachedBookFile(book.id);
  };

  return (
    <>
      <section className="rounded-3xl bg-paper p-4 ring-1 ring-ink/5">
        <Link
          href={`/read?b=${book.id}`}
          onPointerEnter={prewarm}
          onFocus={prewarm}
          onClick={() => haptic("tap")}
          className="flex items-center gap-3.5 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98]"
        >
          {cover ? (
            <img
              src={cover}
              alt=""
              width={56}
              height={84}
              className="h-[84px] w-14 shrink-0 rounded-xl bg-ink/5 object-cover ring-1 ring-ink/5"
            />
          ) : (
            <div className="flex h-[84px] w-14 shrink-0 items-end rounded-xl bg-gradient-to-br from-lemon to-lemon-deep p-2">
              <span className="line-clamp-3 font-serif text-[10px] leading-tight font-semibold text-on-lemon">
                {book.title}
              </span>
            </div>
          )}

          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium tracking-wide text-muted uppercase">Pick up reading</p>
            <p className="mt-0.5 truncate font-serif text-[17px] leading-snug font-semibold">{book.title}</p>
            <p className="truncate text-xs text-muted tabular-nums">
              {[mine.chapter ?? book.author, pct(mine.fraction)].filter(Boolean).join(" · ")}
            </p>

            {/* Progress bar with partner position */}
            <div className="relative mt-2.5 h-1.5 rounded-full bg-ink/8">
              <div className="h-full rounded-full" style={{ width: pct(mine.fraction), background: me.color }} />
              {partner && theirs && (
                <span
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `clamp(10px, ${pct(theirs.fraction)}, calc(100% - 10px))` }}
                  title={`${partner.name} · ${pct(theirs.fraction)}`}
                >
                  <BotHead color={partner.color} size={18} />
                </span>
              )}
            </div>
          </div>

          <span
            className="grid size-11 shrink-0 place-items-center rounded-full bg-lemon text-on-lemon"
            aria-label={`Continue reading ${book.title}`}
          >
            <BookOpenTextIcon className="size-5" />
          </span>
        </Link>

        {/* Curiosity hook + calm daily rhythm ring */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-ink/5 pt-3">
          <p
            className={`flex min-w-0 flex-1 items-center gap-1.5 text-xs ${
              hook.tone === "partner" ? "font-medium text-ink" : "text-muted"
            }`}
          >
            {hook.tone === "partner" && <LockIcon className="size-3 shrink-0 text-lemon-deep" />}
            <span className="truncate">{hook.text.replace(/\s*🔒$/, "")}</span>
          </p>

          <button
            type="button"
            onClick={() => {
              haptic("tick");
              setRitualSheet(true);
            }}
            aria-label="Adjust daily reading rhythm"
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-ink/5 px-2.5 py-1 text-[11px] font-medium tabular-nums transition-transform duration-150 active:scale-95"
          >
            <RitualRing fraction={ritual.fraction} done={ritual.done} size={16} strokeWidth={2.4} />
            <span>{ritual.shortLabel}</span>
          </button>
        </div>
      </section>

      <Sheet open={ritualSheet} onClose={() => setRitualSheet(false)} title="Daily reading rhythm">
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-2xl bg-ink/5 p-3.5">
            <RitualRing fraction={ritual.fraction} done={ritual.done} size={36} strokeWidth={3.5} />
            <div className="min-w-0">
              <p className="font-serif text-[15px] font-semibold">{ritual.label}</p>
              <p className="text-xs text-muted">
                A soft daily rhythm instead of streak pressure — adjust anytime.
              </p>
            </div>
          </div>
          <RitualPicker goal={goal} onChange={changeGoal} />
        </div>
      </Sheet>
    </>
  );
}
