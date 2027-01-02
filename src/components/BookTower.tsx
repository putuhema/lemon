"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenterHorizontalIcon,
  BookOpenIcon,
  BookOpenTextIcon,
  CheckIcon,
  ChevronRightIcon,
  LayersIcon,
  RotateCcwIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";
import { useLemon } from "@/lib/lemon";
import { supabase } from "@/lib/supabase";
import { cachedBookFile } from "@/lib/bookCache";
import { buildBookTower, type TowerBookItem, type TowerFilter } from "@/lib/bookTower";
import { pct } from "@/lib/format";
import { glassDense } from "@/lib/glass";
import { haptic } from "@/lib/haptics";
import type { Book, Progress } from "@/lib/types";
import { Sheet } from "./Sheet";

const DEFAULT_PITCH = -21;
const DEFAULT_YAW = -24;
const MIN_PITCH = -52;
const MAX_PITCH = 12;
const MAX_VISIBLE_BOOKS = 14;

const SHORT_DATE = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function formatFinishedDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return SHORT_DATE.format(ms);
}

/**
 * Full-screen interactive 3D Book Tower — the Home view of Lemon.
 * Stacks every volume you've read (at the base) and are currently reading (on top).
 * Drag freely in 3D to orbit & tilt, tap any volume to slide it out, tidy the stack, or wobble it.
 */
export function BookTower() {
  const { me } = useLemon();
  const reduceMotion = useReducedMotion();

  const [books, setBooks] = useState<Book[] | null>(null);
  const [progress, setProgress] = useState<Progress[]>([]);
  const [filter, setFilter] = useState<TowerFilter>("all");
  const [tidy, setTidy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [rotated, setRotated] = useState(false);
  const [wobbleTick, setWobbleTick] = useState(0);
  const [dragging, setDragging] = useState(false);

  // Spring-driven 3D camera angles
  const rawPitch = useMotionValue(DEFAULT_PITCH);
  const rawYaw = useMotionValue(DEFAULT_YAW);
  const pitch = useSpring(rawPitch, { stiffness: 220, damping: 26, mass: 0.75 });
  const yaw = useSpring(rawYaw, { stiffness: 200, damping: 24, mass: 0.75 });

  // Ground shadow shifts subtly with orbit angle so the tower feels anchored
  const shadowX = useTransform(yaw, (y) => Math.sin((y * Math.PI) / 180) * 18);
  const shadowScale = useTransform(pitch, [MIN_PITCH, MAX_PITCH], [1.08, 0.9]);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPitch: number;
    startYaw: number;
    captured: boolean;
    moved: boolean;
  } | null>(null);

  const load = useCallback(async () => {
    if (!me) return;
    const [booksRes, progRes] = await Promise.all([
      supabase.from("books").select("*").order("created_at", { ascending: false }),
      supabase.from("progress").select("*").eq("reader_id", me.id),
    ]);
    setBooks((booksRes.data ?? []) as Book[]);
    setProgress((progRes.data ?? []) as Progress[]);
  }, [me]);

  useEffect(() => {
    if (!me) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading reader's book tower from Supabase
    load();
    const ch = supabase
      .channel(`book-tower:${me.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "books" }, () => load())
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "progress", filter: `reader_id=eq.${me.id}` },
        (e) => {
          const row = (e.new ?? e.old) as Progress | undefined;
          if (!row) return;
          setProgress((all) => [
            ...all.filter((x) => x.book_id !== row.book_id),
            ...(e.eventType === "DELETE" ? [] : [e.new as Progress]),
          ]);
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [me, load]);

  const tower = useMemo(
    () =>
      me && books
        ? buildBookTower(books, progress, me.id, filter, {
            tidy,
            maxVisible: MAX_VISIBLE_BOOKS,
          })
        : null,
    [me, books, progress, filter, tidy],
  );

  const selectedItem = useMemo(() => {
    if (!tower || !selectedId) return null;
    return tower.visibleItems.find((item) => item.book.id === selectedId) ?? null;
  }, [tower, selectedId]);

  const selectedStackIndex = selectedItem ? selectedItem.stackIndex : -1;

  // Highest currently-reading book gets the iconic dangling cloth ribbon bookmark
  const topReadingIndex = useMemo(() => {
    if (!tower) return -1;
    for (let i = tower.visibleItems.length - 1; i >= 0; i--) {
      if (tower.visibleItems[i].status === "reading") return i;
    }
    return -1;
  }, [tower]);

  const resetView = useCallback(() => {
    rawPitch.set(DEFAULT_PITCH);
    rawYaw.set(DEFAULT_YAW);
    setRotated(false);
    haptic("tick");
  }, [rawPitch, rawYaw]);

  const triggerWobble = useCallback(() => {
    setHasInteracted(true);
    setWobbleTick((n) => n + 1);
    haptic("bump");
  }, []);

  const toggleSelectBook = useCallback(
    (item: TowerBookItem) => {
      setHasInteracted(true);
      if (selectedId === item.book.id) {
        setSelectedId(null);
        haptic("tick");
        return;
      }
      setSelectedId(item.book.id);
      haptic("tap");
      void cachedBookFile(item.book.id);

      // If orbited to the back, smoothly swing back toward the front so the pulled-out book faces you
      const curYaw = rawYaw.get();
      const nearestFront = Math.round((curYaw - DEFAULT_YAW) / 360) * 360 + DEFAULT_YAW;
      if (Math.abs(curYaw - nearestFront) > 55) {
        rawYaw.set(nearestFront);
        rawPitch.set(DEFAULT_PITCH);
        setRotated(false);
      }
    },
    [selectedId, rawYaw, rawPitch],
  );

  // Escape tucks the pulled-out book back into the stack
  useEffect(() => {
    if (!selectedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);

  // Free 2-axis pointer drag to spin 360° & tilt in 3D on both touch and desktop
  const onStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startPitch: rawPitch.get(),
      startYaw: rawYaw.get(),
      captured: false,
      moved: false,
    };
  };

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;

    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.captured) {
      if (Math.hypot(dx, dy) < 6) return;
      d.captured = true;
      d.moved = true;
      setDragging(true);
      setHasInteracted(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
    }

    const nextYaw = d.startYaw + dx * 0.65;
    const nextPitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, d.startPitch - dy * 0.38));
    rawYaw.set(nextYaw);
    rawPitch.set(nextPitch);
    if (!rotated && (Math.abs(nextYaw - DEFAULT_YAW) > 8 || Math.abs(nextPitch - DEFAULT_PITCH) > 6)) {
      setRotated(true);
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (d.captured) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
    }
    setDragging(false);
    if (d.moved) {
      setTimeout(() => {
        if (dragRef.current === d) dragRef.current = null;
      }, 40);
    } else {
      dragRef.current = null;
    }
  };

  if (!me) return null;

  if (!tower) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-5 pt-[calc(env(safe-area-inset-top)+24px)] pb-[calc(env(safe-area-inset-bottom)+104px)]">
        <div className="h-16 w-44 animate-pulse rounded-2xl bg-ink/5" />
        <div className="mt-8 flex-1 animate-pulse rounded-3xl bg-ink/5" />
      </div>
    );
  }

  const activeCount =
    filter === "read"
      ? tower.readCount
      : filter === "reading"
        ? tower.readingCount
        : tower.totalCount;

  return (
    <MotionConfig reducedMotion="user">
      <section className="relative flex min-h-dvh w-full flex-col overflow-hidden">
        {/* Warm studio ambient glow behind the 3D tower */}
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_75%_55%_at_50%_58%,rgba(245,203,46,0.16),transparent_70%)] dark:bg-[radial-gradient(ellipse_75%_55%_at_50%_58%,rgba(245,203,46,0.11),transparent_70%)]"
        />

        {/* Top HUD: book counts, filters, and playful controls */}
        <header className="relative z-10 mx-auto w-full max-w-2xl px-5 pt-[calc(env(safe-area-inset-top)+20px)]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-medium tracking-wider text-muted uppercase">Your book tower</p>
              <h1 className="mt-1 font-serif text-4xl leading-none font-semibold tracking-tight tabular-nums">
                {activeCount}
                <span className="ml-2 font-sans text-[15px] font-medium tracking-normal text-muted">
                  {activeCount === 1 ? "book" : "books"}
                </span>
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-muted tabular-nums">
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-leaf" aria-hidden />
                  <span>
                    <strong className="font-semibold text-ink">{tower.readCount}</strong> read
                  </span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-lemon-deep" aria-hidden />
                  <span>
                    <strong className="font-semibold text-ink">{tower.readingCount}</strong> reading
                  </span>
                </span>
              </div>
            </div>

            {/* Playful tower controls */}
            {tower.totalCount > 0 && (
              <div className="flex shrink-0 items-center gap-1.5">
                {rotated && (
                  <button
                    type="button"
                    onClick={resetView}
                    aria-label="Reset 3D angle"
                    title="Reset view"
                    className="grid size-9 place-items-center rounded-full bg-paper/85 text-muted ring-1 ring-ink/8 backdrop-blur-sm transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:text-ink active:scale-95"
                  >
                    <RotateCcwIcon className="size-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setTidy((v) => !v);
                    setHasInteracted(true);
                    haptic("tick");
                  }}
                  aria-label={tidy ? "Make stack cozy" : "Tidy stack"}
                  aria-pressed={tidy}
                  title={tidy ? "Cozy stack" : "Tidy stack"}
                  className={`grid size-9 place-items-center rounded-full ring-1 transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95 ${
                    tidy
                      ? "bg-lemon text-on-lemon ring-lemon-deep/30"
                      : "bg-paper/85 text-muted ring-ink/8 backdrop-blur-sm hover:text-ink"
                  }`}
                >
                  <AlignCenterHorizontalIcon className="size-4" />
                </button>
                {!reduceMotion && tower.visibleItems.length > 0 && (
                  <button
                    type="button"
                    onClick={triggerWobble}
                    aria-label="Wobble the book tower"
                    title="Wobble tower"
                    className="grid size-9 place-items-center rounded-full bg-paper/85 text-muted ring-1 ring-ink/8 backdrop-blur-sm transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:text-ink active:scale-95"
                  >
                    <SparklesIcon className="size-4" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Filter pills + list sheet trigger */}
          {tower.totalCount > 0 && (
            <div className="mt-3.5 flex items-center justify-between gap-2">
              <div
                className="inline-flex rounded-full bg-paper/75 p-0.5 ring-1 ring-ink/6 backdrop-blur-sm"
                role="tablist"
                aria-label="Filter book stack"
              >
                {(
                  [
                    { id: "all", label: "All", count: tower.totalCount },
                    { id: "read", label: "Read", count: tower.readCount },
                    { id: "reading", label: "Reading", count: tower.readingCount },
                  ] as const
                ).map((tab) => {
                  const active = filter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        if (filter === tab.id) return;
                        setFilter(tab.id);
                        setSelectedId(null);
                        haptic("tick");
                      }}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium tabular-nums transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95 ${
                        active
                          ? "bg-lemon text-on-lemon shadow-xs"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      {tab.label}
                      <span className={`ml-1 ${active ? "opacity-75" : "opacity-65"}`}>{tab.count}</span>
                    </button>
                  );
                })}
              </div>

              {tower.allFiltered.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    haptic("tick");
                    setListOpen(true);
                  }}
                  className="flex shrink-0 items-center gap-0.5 rounded-full px-2.5 py-1 text-xs font-medium text-muted transition-[color,transform] duration-150 hover:text-ink active:scale-95"
                >
                  <span>{tower.hiddenCount > 0 ? `+${tower.hiddenCount} more` : "All books"}</span>
                  <ChevronRightIcon className="size-3.5" />
                </button>
              )}
            </div>
          )}
        </header>

        {/* Full-screen interactive 3D stage */}
        {tower.visibleItems.length === 0 ? (
          <div className="relative z-10 mx-auto flex w-full max-w-2xl flex-1 items-center justify-center px-5 pb-[calc(env(safe-area-inset-bottom)+104px)]">
            <EmptyTowerState filter={filter} totalCount={tower.totalCount} />
          </div>
        ) : (
          <div
            className={`book-tower-viewport relative z-10 flex w-full flex-1 select-none items-center justify-center touch-none pb-[calc(env(safe-area-inset-bottom)+108px)] ${
              dragging ? "cursor-grabbing" : "cursor-grab"
            }`}
            onPointerDown={onStagePointerDown}
            onPointerMove={onStagePointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onDoubleClick={(e) => {
              if ((e.target as HTMLElement).closest("button")) return;
              resetView();
            }}
            onClick={(e) => {
              if (dragRef.current?.moved) return;
              if (!(e.target as HTMLElement).closest("button")) {
                if (selectedId) {
                  setSelectedId(null);
                  haptic("tick");
                }
              }
            }}
          >
            {/* Orbiting 3D scene */}
            <motion.div
              className="book-tower-3d relative flex items-end justify-center"
              style={{
                width: 240,
                height: Math.max(56, tower.towerHeightPx),
                rotateX: reduceMotion ? DEFAULT_PITCH : pitch,
                rotateY: reduceMotion ? DEFAULT_YAW : yaw,
              }}
            >
              {/* Ground shadow plane underneath the stack */}
              <div
                aria-hidden
                className="pointer-events-none absolute left-1/2 bottom-0"
                style={{
                  width: 256,
                  height: 176,
                  marginLeft: -128,
                  marginBottom: -88,
                  transform: "rotateX(90deg) translateZ(-4px)",
                }}
              >
                <motion.div
                  className="size-full rounded-full bg-ink/18 blur-xl dark:bg-black/55"
                  style={{
                    x: reduceMotion ? 0 : shadowX,
                    scale: reduceMotion ? 1 : shadowScale,
                  }}
                />
              </div>

              {/* Stacked 3D Books (bottom -> top) */}
              {tower.visibleItems.map((item, idx) => {
                const isSelected = item.book.id === selectedId;
                const isAboveSelected = selectedStackIndex >= 0 && idx > selectedStackIndex;

                return (
                  <Book3D
                    key={item.book.id}
                    item={item}
                    isSelected={isSelected}
                    isAboveSelected={isAboveSelected}
                    showRibbon={idx === topReadingIndex}
                    ribbonColor={me.color}
                    wobbleTick={wobbleTick}
                    reduceMotion={!!reduceMotion}
                    onSelect={() => {
                      if (dragRef.current?.moved) return;
                      toggleSelectBook(item);
                    }}
                  />
                );
              })}
            </motion.div>

            {/* Quiet footer caption above the floating bottom nav (fades out while a book is selected) */}
            <div
              className={`pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+88px)] z-10 mx-auto flex max-w-2xl items-center justify-between gap-2 px-6 text-xs text-muted transition-opacity duration-200 ${
                selectedItem ? "opacity-0" : "opacity-100"
              }`}
            >
              <span className="truncate">
                {tower.heightComparison}
                {tower.estimatedHeightCm > 0 ? ` · ~${tower.estimatedHeightCm} cm` : ""}
              </span>
              <span
                className={`shrink-0 transition-opacity duration-300 ${
                  hasInteracted ? "opacity-0" : "opacity-85"
                }`}
              >
                Drag to spin · Tap a book
              </span>
            </div>
          </div>
        )}

        {/* Floating pulled-out book inspector (anchored above bottom nav — never shifts the 3D tower) */}
        <AnimatePresence>
          {selectedItem && (
            <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+84px)] z-20 mx-auto w-full max-w-2xl px-4">
              <motion.div
                key={selectedItem.book.id}
                initial={{ opacity: 0, y: 12, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.97 }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                className={`pointer-events-auto rounded-3xl p-3.5 ${glassDense}`}
              >
                <div className="flex items-center gap-3">
                  {/* Matching typographic clothbound mini-volume */}
                  <div
                    className="book-tower-spine-sheen flex h-16 w-11 shrink-0 items-end overflow-hidden rounded-xl p-1.5 ring-1 ring-ink/10"
                    style={{ backgroundColor: selectedItem.palette.spine, color: selectedItem.palette.ink }}
                  >
                    <span className="line-clamp-3 font-serif text-[8.5px] leading-tight font-semibold">
                      {selectedItem.book.title}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {selectedItem.status === "read" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-leaf/15 px-2 py-0.5 text-[10.5px] font-semibold text-leaf">
                          <CheckIcon className="size-3" />
                          Finished
                          {formatFinishedDate(selectedItem.progress.finished_at)
                            ? ` · ${formatFinishedDate(selectedItem.progress.finished_at)}`
                            : ""}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-lemon/30 px-2 py-0.5 text-[10.5px] font-semibold text-ink tabular-nums">
                          Reading · {pct(selectedItem.progress.fraction)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate font-serif text-[16px] leading-snug font-semibold">
                      {selectedItem.book.title}
                    </p>
                    <p className="truncate text-xs text-muted">
                      {selectedItem.status === "reading" && selectedItem.progress.chapter
                        ? selectedItem.progress.chapter
                        : selectedItem.book.author ?? "On your shelf"}
                    </p>
                    {selectedItem.status === "reading" && (
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-ink/10">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: pct(selectedItem.progress.fraction),
                            background: me.color,
                          }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <div className="flex flex-col gap-1.5">
                      <Link
                        href={`/read?b=${selectedItem.book.id}`}
                        onClick={() => haptic("tap")}
                        onPointerEnter={() => void cachedBookFile(selectedItem.book.id)}
                        className="inline-flex items-center justify-center gap-1 rounded-full bg-lemon px-3.5 py-1.5 text-xs font-semibold text-on-lemon transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95"
                      >
                        <BookOpenTextIcon className="size-3.5" />
                        <span>{selectedItem.status === "read" ? "Revisit" : "Read"}</span>
                      </Link>
                      <Link
                        href={`/book?b=${selectedItem.book.id}`}
                        onClick={() => haptic("tick")}
                        className="inline-flex items-center justify-center rounded-full bg-ink/8 px-3.5 py-1 text-[11px] font-medium text-ink transition-transform duration-150 active:scale-95"
                      >
                        Notes
                      </Link>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(null);
                        haptic("tick");
                      }}
                      aria-label="Close book details"
                      className="grid size-7 shrink-0 self-start place-items-center rounded-full text-muted transition-[background-color,color] duration-150 hover:bg-ink/8 hover:text-ink"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </section>

      {/* Full book stack list sheet */}
      <Sheet
        open={listOpen}
        onClose={() => setListOpen(false)}
        title={
          filter === "read"
            ? `Read (${tower.readCount})`
            : filter === "reading"
              ? `Currently reading (${tower.readingCount})`
              : `Your book tower (${tower.totalCount})`
        }
      >
        <div className="space-y-2 pb-2">
          {[...tower.allFiltered].reverse().map((item) => (
            <Link
              key={item.book.id}
              href={`/read?b=${item.book.id}`}
              onClick={() => {
                haptic("tap");
                setListOpen(false);
              }}
              className="flex items-center gap-3 rounded-2xl bg-ink/[0.04] p-2.5 transition-transform duration-150 active:scale-[0.98]"
            >
              <div
                className="book-tower-spine-sheen flex h-14 w-10 shrink-0 items-end overflow-hidden rounded-lg p-1.5 ring-1 ring-ink/10"
                style={{ backgroundColor: item.palette.spine, color: item.palette.ink }}
              >
                <span className="line-clamp-3 font-serif text-[8px] leading-tight font-semibold">
                  {item.book.title}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-serif text-[15px] leading-snug font-semibold">
                  {item.book.title}
                </p>
                <p className="truncate text-xs text-muted tabular-nums">
                  {item.status === "read"
                    ? [
                        "Finished",
                        formatFinishedDate(item.progress.finished_at),
                        item.book.author,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : [pct(item.progress.fraction), item.progress.chapter ?? item.book.author]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
              </div>
              {item.status === "read" ? (
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-leaf/15 text-leaf">
                  <CheckIcon className="size-3.5" />
                </span>
              ) : (
                <span className="shrink-0 rounded-full bg-lemon/30 px-2.5 py-1 text-[11px] font-semibold text-ink tabular-nums">
                  {pct(item.progress.fraction)}
                </span>
              )}
            </Link>
          ))}
        </div>
      </Sheet>
    </MotionConfig>
  );
}

/** Single interactive 6-sided clothbound 3D volume displaying only the book's title. */
function Book3D({
  item,
  isSelected,
  isAboveSelected,
  showRibbon,
  ribbonColor,
  wobbleTick,
  reduceMotion,
  onSelect,
}: {
  item: TowerBookItem;
  isSelected: boolean;
  isAboveSelected: boolean;
  showRibbon: boolean;
  ribbonColor: string;
  wobbleTick: number;
  reduceMotion: boolean;
  onSelect: () => void;
}) {
  const { book, progress, status, palette, geometry, stackIndex } = item;
  const { width: W, depth: D, thickness: H, offsetX, offsetZ, yaw, bottomY } = geometry;

  // Wobble wave amplitude: books higher in the tower sway slightly further
  const [wobbleDeg, setWobbleDeg] = useState(0);
  useEffect(() => {
    if (wobbleTick === 0 || reduceMotion) return;
    const dir = (stackIndex + wobbleTick) % 2 === 0 ? 1 : -1;
    const amp = Math.min(13, 3.5 + stackIndex * 1.15);
    const delay = stackIndex * 28;
    const t1 = setTimeout(() => setWobbleDeg(dir * amp), delay);
    const t2 = setTimeout(() => setWobbleDeg(-dir * amp * 0.45), delay + 140);
    const t3 = setTimeout(() => setWobbleDeg(0), delay + 280);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [wobbleTick, stackIndex, reduceMotion]);

  const targetX = offsetX + (isSelected ? 10 : 0);
  const targetY = isSelected ? -6 : isAboveSelected ? -8 : 0;
  const targetZ = offsetZ + (isSelected ? 44 : 0);
  const targetRotateY = yaw + (isSelected ? 5 : 0) + wobbleDeg;
  const targetRotateZ = isSelected ? -1.5 : 0;

  const readPct = Math.round(Math.min(1, Math.max(0, progress.fraction ?? 0)) * 100);

  return (
    <motion.div
      className="book-tower-item book-tower-3d absolute left-1/2"
      style={{
        width: W,
        height: H,
        marginLeft: -W / 2,
        bottom: bottomY,
      }}
      initial={
        reduceMotion
          ? false
          : {
              x: offsetX,
              y: -18 - Math.min(stackIndex * 4, 24),
              z: offsetZ,
              rotateY: yaw,
              rotateZ: 0,
              scale: 0.96,
            }
      }
      animate={{
        x: targetX,
        y: targetY,
        z: targetZ,
        rotateY: targetRotateY,
        rotateZ: targetRotateZ,
        scale: 1,
      }}
      transition={
        reduceMotion
          ? { duration: 0.15 }
          : {
              type: "spring",
              stiffness: 300,
              damping: 22,
              mass: 0.8,
            }
      }
    >
      <div
        className="book-tower-item-inner book-tower-3d relative size-full"
        data-selected={isSelected ? "true" : "false"}
      >
        {/* 1. FRONT SPINE (interactive button face — title only + status marker) */}
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={isSelected}
          aria-label={
            status === "read"
              ? `${book.title}, finished`
              : `${book.title}, currently reading, ${readPct}%`
          }
          className="book-tower-face book-tower-spine-sheen flex items-center gap-2 overflow-hidden rounded-[3px] px-3 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-lemon"
          style={{
            left: 0,
            top: 0,
            width: W,
            height: H,
            transform: `translateZ(${D / 2}px)`,
            backgroundColor: palette.spine,
            color: palette.ink,
            boxShadow: isSelected
              ? `inset 0 0 0 1.5px ${palette.accent}, 0 6px 16px rgba(0,0,0,0.22)`
              : `inset 0 1px 0 rgba(255,255,255,0.24), inset 0 -1px 0 ${palette.spineDark}`,
          }}
        >
          {/* Decorative clothbound spine bands */}
          <span
            aria-hidden
            className="h-[68%] w-[2px] shrink-0 rounded-full opacity-55"
            style={{ backgroundColor: palette.accent }}
          />
          <span
            aria-hidden
            className="-ml-1 h-[68%] w-[1px] shrink-0 rounded-full opacity-35"
            style={{ backgroundColor: palette.accent }}
          />

          {/* Book title on the spine */}
          <span className="min-w-0 flex-1 truncate font-serif text-[12px] font-semibold tracking-tight">
            {book.title}
          </span>

          {/* Status indicator right on the spine */}
          {status === "read" ? (
            <span
              aria-hidden
              className="grid size-4 shrink-0 place-items-center rounded-full"
              style={{ backgroundColor: "rgba(255,255,255,0.18)" }}
            >
              <CheckIcon className="size-2.5" strokeWidth={2.75} />
            </span>
          ) : (
            <span
              aria-hidden
              className="shrink-0 rounded-full px-1.5 py-0.5 font-sans text-[9.5px] font-bold tabular-nums"
              style={{ backgroundColor: "#F5CB2E", color: "#2E2A1F" }}
            >
              {readPct}%
            </span>
          )}

          {/* Reading progress hairline along bottom of spine */}
          {status === "reading" && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px] bg-black/20"
            >
              <span
                className="block h-full"
                style={{ width: `${Math.max(6, readPct)}%`, backgroundColor: "#F5CB2E" }}
              />
            </span>
          )}
        </button>

        {/* 2. BACK SPINE (title only for complete 360° orbit) */}
        <div
          aria-hidden
          onClick={onSelect}
          className="book-tower-face book-tower-spine-sheen flex cursor-pointer items-center justify-between rounded-[3px] px-3"
          style={{
            left: 0,
            top: 0,
            width: W,
            height: H,
            transform: `rotateY(180deg) translateZ(${D / 2}px)`,
            backgroundColor: palette.spineDark,
            color: palette.ink,
          }}
        >
          <span className="h-[55%] w-[2px] rounded-full opacity-35" style={{ backgroundColor: palette.accent }} />
          <span className="truncate px-2 font-serif text-[11px] opacity-75">{book.title}</span>
          <span className="h-[55%] w-[2px] rounded-full opacity-35" style={{ backgroundColor: palette.accent }} />
        </div>

        {/* 3. TOP COVER (clean embossed clothbound hardcover with title only) */}
        <div
          aria-hidden
          onClick={onSelect}
          className="book-tower-face cursor-pointer overflow-hidden rounded-[3px]"
          style={{
            left: 0,
            top: (H - D) / 2,
            width: W,
            height: D,
            transform: `rotateX(90deg) translateZ(${H / 2}px)`,
            backgroundColor: palette.cover,
            boxShadow:
              "inset 0 0 0 1px rgba(255,255,255,0.14), inset 0 -12px 20px rgba(0,0,0,0.16)",
          }}
        >
          {/* Subtle cloth hinge crease along the front spine edge */}
          <div className="pointer-events-none absolute inset-x-0 bottom-2.5 h-[1.5px] bg-black/18" />
          {/* Embossed foil frame */}
          <div
            className="pointer-events-none absolute inset-2.5 rounded-[2px] border opacity-30"
            style={{ borderColor: palette.accent }}
          />
          <div
            className="relative flex size-full items-center justify-center px-5 py-4 text-center"
            style={{ color: palette.ink }}
          >
            <p className="line-clamp-3 font-serif text-[13px] leading-snug font-semibold tracking-tight opacity-95">
              {book.title}
            </p>
          </div>
        </div>

        {/* 4. BOTTOM COVER */}
        <div
          aria-hidden
          className="book-tower-face rounded-[3px]"
          style={{
            left: 0,
            top: (H - D) / 2,
            width: W,
            height: D,
            transform: `rotateX(-90deg) translateZ(${H / 2}px)`,
            backgroundColor: palette.spineDark,
          }}
        />

        {/* 5. RIGHT FORE-EDGE (recessed cream paper pages inside hardcover boards) */}
        <div
          aria-hidden
          onClick={onSelect}
          className="book-tower-face book-tower-pages cursor-pointer rounded-[1px]"
          style={{
            left: (W - D) / 2,
            top: 0,
            width: D,
            height: H,
            transform: `rotateY(90deg) translateZ(${W / 2 - 1}px)`,
            backgroundColor: palette.page,
            borderTop: `2.5px solid ${palette.cover}`,
            borderBottom: `2.5px solid ${palette.spineDark}`,
          }}
        />

        {/* 6. LEFT FORE-EDGE (cream paper pages on opposite side for 360° orbit) */}
        <div
          aria-hidden
          onClick={onSelect}
          className="book-tower-face book-tower-pages cursor-pointer rounded-[1px]"
          style={{
            left: (W - D) / 2,
            top: 0,
            width: D,
            height: H,
            transform: `rotateY(-90deg) translateZ(${W / 2 - 1}px)`,
            backgroundColor: palette.page,
            borderTop: `2.5px solid ${palette.cover}`,
            borderBottom: `2.5px solid ${palette.spineDark}`,
          }}
        />

        {/* Single cloth ribbon bookmark peeking neatly from the right page-block of the top active book */}
        {showRibbon && (
          <div
            aria-hidden
            className="book-tower-bookmark pointer-events-none absolute top-[50%] h-9 w-3 shadow-sm"
            style={{
              left: W / 2 - 6,
              backgroundColor: ribbonColor || "#F5CB2E",
              transform: `rotateY(90deg) translateZ(${W / 2 + 0.5}px) translateX(-22px) rotate(4deg)`,
            }}
          />
        )}
      </div>
    </motion.div>
  );
}

function EmptyTowerState({ filter, totalCount }: { filter: TowerFilter; totalCount: number }) {
  const heading =
    totalCount === 0
      ? "Your book tower starts here"
      : filter === "read"
        ? "No finished books yet"
        : "Nothing currently open";
  const body =
    totalCount === 0
      ? "Read at least 30% of a book from your shelf to lay the first volume on your stack."
      : filter === "read"
        ? "Finish a book you’re reading to cement the first stone at the base of your tower."
        : "Books you’re reading appear here once you’ve reached at least 30%.";

  return (
    <div className="flex w-full flex-col items-center rounded-3xl border-2 border-dashed border-ink/10 px-6 py-12 text-center">
      <div className="grid size-12 place-items-center rounded-2xl bg-lemon/25 text-ink">
        {totalCount === 0 ? <LayersIcon className="size-5" /> : <BookOpenIcon className="size-5" />}
      </div>
      <p className="mt-3 font-serif text-base font-semibold">{heading}</p>
      <p className="mt-1 max-w-xs text-xs text-muted">{body}</p>
      <Link
        href="/reading"
        onClick={() => haptic("tap")}
        className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-lemon px-4 py-2 text-xs font-semibold text-on-lemon transition-transform duration-150 active:scale-95"
      >
        Open shelf
      </Link>
    </div>
  );
}
