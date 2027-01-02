"use client";

/* eslint-disable @typescript-eslint/no-explicit-any -- foliate-js is untyped */

import Link from "next/link";
import { memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLemon } from "@/lib/lemon";
import { supabase } from "@/lib/supabase";
import { cachedBookFile, loadBookFile } from "@/lib/bookCache";
import { addDays, computeStreak, localDay, logPages, PAGES_PER_DAY } from "@/lib/streak";
import { saveProgress, isOffline, useOffline } from "@/lib/offline";
import { haptic, sinceLastHaptic } from "@/lib/haptics";
import { resolvePageSwipe } from "@/lib/swipe";
import { isDark } from "@/lib/theme";
import { countBy, groupBy } from "@/lib/collections";
import { PeekBot, type Peek } from "@/components/PeekBot";
import { QuoteCard } from "@/components/QuoteCard";
import { ConfirmButton } from "@/components/ConfirmButton";
import {
  applyReaderChromeBg,
  bookCSS,
  DEFAULT_PREFS,
  LINE_FOCUS_OPTIONS,
  optionOutlineShadow,
  PAGE_TRANSITIONS,
  READING_FLOWS,
  resolveInitialPrefs,
  SPOILER_SLACK,
  THEMES,
  visibleAnnotations,
  visibleAnnotationsKey,
  type LineFocusSize,
  type LineSpacing,
  type PageTransition,
  type Prefs,
  type ReadingFlow,
} from "@/lib/readerStyle";
import {
  buildTrackMarkers,
  collapseCached,
  detectMilestone,
  didCatchUpToPartner,
  formatMinutesLeft,
  isCfiInPageRange,
  isTypingTarget,
  makePageRange,
  milestoneInfo,
  moodForReaction,
  splitPageDoodles,
  updateReadingPace,
  type ReadingMilestone,
  type TrackMarker,
} from "@/lib/readerFun";
import {
  AMBIENCE_OPTIONS,
  DEFAULT_AMBIENCE_PREFS,
  loadAmbiencePrefs,
  ReaderAudioEngine,
  saveAmbiencePrefs,
  type AmbienceMode,
  type AmbiencePrefs,
} from "@/lib/readerAmbience";
import {
  computeRitualProgress,
  countWaitingPartnerNotes,
  dayPeriodWord,
  DEFAULT_RITUAL_GOAL,
  formatAbsenceGreeting,
  getBookLastOpened,
  loadRitualGoal,
  loadTodayRitual,
  markBookOpened,
  pickMemoryAnchor,
  recordRitualChapter,
  recordRitualSeconds,
  saveRitualGoal,
  shouldShowRecap,
  type RitualGoal,
  type TodayRitual,
} from "@/lib/readingRitual";
import type {
  Annotation,
  Book,
  Bookmark,
  HighlightStyle,
  InkStroke,
  PageDoodle,
  Progress,
  Reply,
  StickyColor,
  StickyNote,
} from "@/lib/types";
import { pct } from "@/lib/format";
import {
  formatNotesAsMarkdown,
  HIGHLIGHT_SWATCHES,
  resolveHighlightColor,
  resolveHighlightStyle,
} from "@/lib/notetaking";
import {
  createStickyNote,
  deleteStickyNote,
  enrichAnnotation,
  enrichAnnotations,
  insertAnnotationResilient,
  loadPageDoodles,
  loadStickyNotes,
  updateStickyNote,
  upsertPageDoodle,
} from "@/lib/notesStore";
import { Avatar } from "@/components/Avatar";
import { BotHead } from "@/components/BotHead";
import { DoodleOverlay, DoodleSvg, type StudioTool } from "@/components/DoodleCanvas";
import { InkToolbar } from "@/components/InkToolbar";
import {
  BookFinishedCard,
  ChapterBanner,
  QuickReactStrip,
  ReactionBurstLayer,
  type ChapterBannerData,
  type SparkItem,
} from "@/components/ReaderMoments";
import { PreviouslyCard } from "@/components/PreviouslyCard";
import { RitualPicker, RitualRing } from "@/components/RitualRing";
import { Sheet } from "@/components/Sheet";
import { StickyNoteCard, StickyNoteEditor } from "@/components/StickyNoteCard";
import { StickyNoteLayer } from "@/components/StickyNoteLayer";
import { readerGlass, readerGlassDark } from "@/lib/glass";
import {
  ALargeSmallIcon,
  BookAIcon,
  BookmarkIcon,
  Trash2Icon,
  CloudOffIcon,
  Undo2Icon,
  XIcon,
  ChevronLeftIcon,
  CopyIcon,
  HeadphonesIcon,
  ListIcon,
  LocateFixedIcon,
  LockIcon,
  MessageCircleIcon,
  MessageSquareQuoteIcon,
  PenToolIcon,
  SearchIcon,
  SparklesIcon,
  StickyNoteIcon,
  Volume2Icon,
  type LucideIcon,
} from "lucide-react";
import { extractContextFromRange, extractLookupWord, extractWordAtPoint, isLookupCandidate } from "@/lib/dictionary";
import { DictionarySheet, type DictionaryTarget } from "@/components/DictionarySheet";
import { LineFocusOverlay } from "@/components/LineFocusOverlay";
import { ListenPlayer } from "@/components/ListenPlayer";
import { extractChapterSpans, type SpokenSpan } from "@/lib/listenSync";
import { playPageTransition, playPageTurnShadow } from "@/components/PageTransition";
import { LemonMark } from "@/components/LemonMark";
import { AnnotationThread, HighlightActionBar, NoteComposer } from "@/components/Notes";

type Loc = {
  cfi: string;
  fraction: number;
  chapter: string | null;
  sectionMin?: number | null;
  totalMin?: number | null;
};
type Sel = { index: number; range: Range; text: string };
type TocItem = { label: string; href: string; subitems?: TocItem[] };
type SearchGroup = { label: string; subitems: Array<{ cfi: string; excerpt: { pre: string; match: string; post: string } }> };
type FooterMode = "pct" | "time" | "session";

export default function ReadPage() {
  return (
    <Suspense>
      <Reader />
    </Suspense>
  );
}

function usePrefs() {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  useEffect(() => {
    try {
      const saved = localStorage.getItem("lemon-prefs");
      const resolved = resolveInitialPrefs(saved, isDark());
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading saved settings after mount
      if (saved || resolved !== DEFAULT_PREFS) setPrefs(resolved);
    } catch {}
  }, []);
  const update = useCallback((p: Partial<Prefs>) => {
    setPrefs((old) => {
      const next = { ...old, ...p };
      localStorage.setItem("lemon-prefs", JSON.stringify(next));
      return next;
    });
  }, []);
  return [prefs, update] as const;
}

const CHAPTER_ONE =
  /\b(chapter|bab|prologue|prolog|part (one|1|i)\b|book (one|1|i)\b)/i;
const FRONT_MATTER =
  /^(cover|title|half.?title|contents|table of contents|copyright|license|licence|dedication|epigraph|preface|foreword|introduction|acknowledg|list of|illustrations|about|also by|praise|daftar isi|kata pengantar|halaman)/i;

/** Where the story starts: the first "Chapter…" entry, or the first entry that isn't front matter. */
function findStoryStart(toc: TocItem[], bookTitle = ""): string | undefined {
  const flat: TocItem[] = [];
  const walk = (items: TocItem[]) =>
    items.forEach((it) => {
      flat.push(it);
      if (it.subitems?.length) walk(it.subitems);
    });
  walk(toc);
  const chapter = flat.find((it) => CHAPTER_ONE.test(it.label ?? ""));
  if (chapter?.href) return chapter.href;
  // Otherwise the first entry that isn't front matter or the book's own title page
  const squash = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  const title = squash(bookTitle);
  return flat.find((it) => {
    const label = (it.label ?? "").trim();
    return (it.href && !FRONT_MATTER.test(label) && !(title && squash(label) === title));
  })?.href;
}

/** Extract text from a specific DOM range (current visible page or selection) to the end of the chapter. */
function extractChapterTextFrom(doc: Document | undefined, startRange?: Range | null): string {
  if (!doc?.body) return "";
  if (startRange && startRange.startContainer?.ownerDocument === doc) {
    try {
      const r = doc.createRange();
      r.setStart(startRange.startContainer, startRange.startOffset);
      r.setEnd(doc.body, doc.body.childNodes.length);
      const sliced = r.toString().trim();
      if (sliced) return sliced;
    } catch {
      /* fall back to full section text */
    }
  }
  return (doc.body.innerText || doc.body.textContent || "").trim();
}

/** Is this spot (a CFI) on the page you're looking at? */
function onPage(cfi: string, pageCfi?: string | null) {
  return isCfiInPageRange(cfi, makePageRange(pageCfi));
}

/** Late evening counts as "tonight" until 4 am. */
const isNight = (d = new Date()) => d.getHours() >= 23 || d.getHours() < 4;
const nightKey = (d = new Date()) =>
  `lemon-goodnight-${localDay(d.getHours() < 4 ? new Date(d.getTime() - 86400000) : d)}`;
const SEEN_KEY = "lemon-seen-notes";

/** Partner notes you've already reacted to (so heart eyes happen once per note). */
let seenNotes: Set<string> | null = null;
function seen() {
  if (!seenNotes) {
    try {
      seenNotes = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]"));
    } catch {
      seenNotes = new Set();
    }
  }
  return seenNotes;
}
function markSeen(ids: string[]) {
  const set = seen();
  ids.forEach((x) => set.add(x));
  localStorage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-500)));
}

function rangeFraction(view: any, index: number, range: Range) {
  const fr: number[] = view.getSectionFractions();
  const start = fr[index] ?? 0;
  const end = fr[index + 1] ?? 1;
  const doc = range.startContainer.ownerDocument!;
  const pre = doc.createRange();
  pre.setStart(doc.body, 0);
  pre.setEnd(range.startContainer, range.startOffset);
  const total = doc.body.textContent?.length || 1;
  return Math.min(1, Math.max(0, start + (end - start) * (pre.toString().length / total)));
}

function Reader() {
  const search = useSearchParams();
  // The book is in the address (/read?b=…) so this page is static and opens offline
  const id = search.get("b") ?? "";
  const joinOnOpen = search.get("join") === "1";
  // Open at a highlight (from "A moment from us" on Home)
  const openAt = search.get("at");
  const {
    me,
    partner,
    partnerActivity,
    partnerLive,
    partnerReaction,
    setActivity,
    sendPosition,
    sendReaction,
    nudge,
    toast,
    colorOf,
    nameOf,
  } = useLemon();

  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<any>(null);
  const [book, setBook] = useState<Book | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [loc, setLoc] = useState<Loc | null>(null);
  const [maxFraction, setMaxFraction] = useState(0);
  const [partnerProg, setPartnerProg] = useState<Progress | null>(null);
  const [anns, setAnns] = useState<Annotation[]>([]);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [stickies, setStickies] = useState<StickyNote[]>([]);
  const [doodles, setDoodles] = useState<PageDoodle[]>([]);
  const [chrome, setChrome] = useState(false);
  const [prefs, setPrefs] = usePrefs();
  const [selection, setSelection] = useState<Sel | null>(null);
  const [composer, setComposer] = useState(false);
  const [openCfi, setOpenCfi] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | "notes" | "type" | "toc" | "live">(null);
  const [notesFilter, setNotesFilter] = useState<"all" | "highlights" | "stickies">("all");
  const [notesQuery, setNotesQuery] = useState("");
  const [hlColor, setHlColor] = useState<string>(HIGHLIGHT_SWATCHES[0].hex);
  const [hlStyle, setHlStyle] = useState<HighlightStyle>("highlight");
  const [studioActive, setStudioActive] = useState(false);
  const studioActiveRef = useRef(false);
  useEffect(() => {
    studioActiveRef.current = studioActive;
  }, [studioActive]);
  const lastSwipeAtRef = useRef(0);
  const [dictMode, setDictMode] = useState(false);
  const [dictTarget, setDictTarget] = useState<DictionaryTarget | null>(null);
  const [listenOpen, setListenOpen] = useState(false);
  const [listenSpans, setListenSpans] = useState<SpokenSpan[]>([]);
  const [listenSession, setListenSession] = useState(0);
  const listenOpenRef = useRef(false);
  const listenSpansRef = useRef<SpokenSpan[]>([]);
  const ttsCfiRef = useRef<string | null>(null);
  const ttsNavigatingRef = useRef(false);
  const manualTurnSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listenSentences = useMemo(() => listenSpans.map((s) => s.text), [listenSpans]);
  const dictModeRef = useRef(false);
  useEffect(() => {
    dictModeRef.current = dictMode;
  }, [dictMode]);
  const [studioTool, setStudioTool] = useState<StudioTool>("highlighter");
  const [inkColor, setInkColor] = useState<string>(HIGHLIGHT_SWATCHES[0].hex);
  const [inkSize, setInkSize] = useState<number>(4.5);
  const [stickyColor, setStickyColor] = useState<StickyColor>("lemon");
  const [undoStack, setUndoStack] = useState<Array<{ cfi: string; fraction: number; strokes: InkStroke[] }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ cfi: string; fraction: number; strokes: InkStroke[] }>>([]);
  const [editingSticky, setEditingSticky] = useState<StickyNote | null>(null);
  const [draftStickyPos, setDraftStickyPos] = useState<{
    cfi: string;
    x: number;
    y: number;
    fraction: number;
    initialBody?: string;
  } | null>(null);
  const doodlesRef = useRef<PageDoodle[]>([]);
  useEffect(() => {
    doodlesRef.current = doodles;
  });
  const [following, setFollowing] = useState(false);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [tocTab, setTocTab] = useState<"chapters" | "bookmarks" | "search">("chapters");
  const [bookQuery, setBookQuery] = useState("");
  const [bookSearchHits, setBookSearchHits] = useState<SearchGroup[]>([]);
  const [bookSearching, setBookSearching] = useState(false);
  const [bookSearchPct, setBookSearchPct] = useState(0);
  const searchRunRef = useRef(0);
  const [returnTo, setReturnTo] = useState<{
    cfi: string;
    label: string;
  } | null>(null);
  const [showTip, setShowTip] = useState(false);
  const returnTurns = useRef<number | null>(null);
  const [peek, setPeek] = useState<Peek | null>(null);
  const [goodnight, setGoodnight] = useState(false);
  const [cardFor, setCardFor] = useState<Annotation | null>(null);
  const [sparks, setSparks] = useState<SparkItem[]>([]);
  const [chapterBanner, setChapterBanner] = useState<ChapterBannerData | null>(null);
  const [finishedCelebration, setFinishedCelebration] = useState(false);
  const [sessionPages, setSessionPages] = useState(0);
  const [footerMode, setFooterMode] = useState<FooterMode>("pct");
  const [ambience, setAmbience] = useState<AmbiencePrefs>(DEFAULT_AMBIENCE_PREFS);
  const [ritualGoal, setRitualGoal] = useState<RitualGoal>(DEFAULT_RITUAL_GOAL);
  const [todayRitual, setTodayRitual] = useState<TodayRitual>({ day: "", activeSeconds: 0, chaptersCompleted: 0 });
  const [recapGapMs, setRecapGapMs] = useState<number | null>(null);
  const [showRecap, setShowRecap] = useState(false);
  const ritualGoalRef = useRef<RitualGoal>(DEFAULT_RITUAL_GOAL);
  const ritualDoneCelebratedRef = useRef(false);
  const lastActivityAtRef = useRef(0);
  const audioRef = useRef<ReaderAudioEngine | null>(null);
  const ambienceRef = useRef<AmbiencePrefs>(DEFAULT_AMBIENCE_PREFS);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pageTurns = useRef(0);
  const lastTurnAtRef = useRef<number | null>(null);
  const paceSecRef = useRef<number | null>(null);
  const prevChapterRef = useRef<string | null>(null);
  const milestonesHitRef = useRef<Set<ReadingMilestone>>(new Set());
  const caughtUpPartnerRef = useRef(false);
  const cfiSectionCacheRef = useRef<Map<string, number>>(new Map());
  const modalOpenRef = useRef(false);

  /** A bot peeks in from the page edge for a moment. */
  const showPeek = useCallback((p: Omit<Peek, "key">) => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    setPeek({ ...p, key: Date.now() });
    peekTimer.current = setTimeout(() => setPeek(null), 2700);
  }, []);

  const showBanner = useCallback((eyebrow: string, title: string, meta?: string) => {
    if (bannerTimer.current) clearTimeout(bannerTimer.current);
    setChapterBanner({ key: Date.now(), eyebrow, title, meta });
    bannerTimer.current = setTimeout(() => setChapterBanner(null), 2900);
  }, []);

  const launchSpark = useCallback((emoji: string, side: "left" | "right" = "right") => {
    const base = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const burst: SparkItem[] = [0, 1, 2].map((idx) => ({
      id: `${base}-${idx}`,
      emoji,
      side,
      drift: idx * 14 + Math.round(Math.random() * 10),
    }));
    setSparks((cur) => [...cur.slice(-9), ...burst]);
    setTimeout(() => {
      const ids = new Set(burst.map((b) => b.id));
      setSparks((cur) => cur.filter((s) => !ids.has(s.id)));
    }, 1550);
  }, []);

  const tossReaction = useCallback(
    (emoji: string) => {
      haptic("tap");
      launchSpark(emoji, "right");
      if (partnerHereRef.current) {
        sendReaction(id, emoji);
      } else if (meRef.current) {
        showPeek({ color: meRef.current.color, mood: moodForReaction(emoji), side: "left", label: meRef.current.name, bubble: emoji });
      }
    },
    [id, launchSpark, sendReaction, showPeek],
  );

  // Load saved ambience & daily rhythm preferences + manage Web Audio lifecycle cleanly
  useEffect(() => {
    const saved = loadAmbiencePrefs();
    const savedGoal = loadRitualGoal();
    const savedToday = loadTodayRitual();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate client-only reader settings
    setAmbience(saved);
    ambienceRef.current = saved;
    setRitualGoal(savedGoal);
    ritualGoalRef.current = savedGoal;
    setTodayRitual(savedToday);
    ritualDoneCelebratedRef.current = computeRitualProgress(savedGoal, savedToday).done;
    lastActivityAtRef.current = Date.now();
    const engine = new ReaderAudioEngine();
    audioRef.current = engine;
    const onVis = () => {
      if (document.visibilityState === "hidden") engine.pause();
      else {
        engine.resume();
        lastActivityAtRef.current = Date.now();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      engine.destroy();
      audioRef.current = null;
      if (peekTimer.current) clearTimeout(peekTimer.current);
      if (bannerTimer.current) clearTimeout(bannerTimer.current);
    };
  }, []);

  const updateRitualGoal = useCallback((next: RitualGoal) => {
    saveRitualGoal(next);
    setRitualGoal(next);
    ritualGoalRef.current = next;
    ritualDoneCelebratedRef.current = computeRitualProgress(next, loadTodayRitual()).done;
  }, []);

  const celebrateRitualIfJustCompleted = useCallback(
    (nextToday: TodayRitual) => {
      if (ritualDoneCelebratedRef.current) return;
      const prog = computeRitualProgress(ritualGoalRef.current, nextToday, dayPeriodWord());
      if (!prog.done) return;
      ritualDoneCelebratedRef.current = true;
      haptic("success");
      launchSpark("🍋", "right");
      showBanner("Daily reading rhythm", prog.label);
      if (meRef.current) {
        showPeek({
          color: meRef.current.color,
          mood: "happy",
          side: "left",
          label: meRef.current.name,
          bubble: prog.shortLabel,
        });
      }
    },
    [launchSpark, showBanner, showPeek],
  );

  // Calm active-reading timer: ticks every 10s while reading (pauses if tab hidden or idle > 2.5m)
  useEffect(() => {
    if (status !== "ready") return;
    lastActivityAtRef.current = Date.now();
    const idTimer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastActivityAtRef.current > 150_000) return;
      const next = recordRitualSeconds(10);
      setTodayRitual(next);
      celebrateRitualIfJustCompleted(next);
    }, 10_000);
    return () => clearInterval(idTimer);
  }, [status, celebrateRitualIfJustCompleted]);

  const updateAmbience = useCallback((patch: Partial<AmbiencePrefs>) => {
    setAmbience((prev) => {
      const next = { ...prev, ...patch };
      ambienceRef.current = next;
      saveAmbiencePrefs(next);
      audioRef.current?.setMode(next.mode, next.volume);
      return next;
    });
  }, []);

  // Receive live reactions from partner on this book
  const lastReactionIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!partnerReaction || partnerReaction.bookId !== id || !partner) return;
    if (lastReactionIdRef.current === partnerReaction.id) return;
    lastReactionIdRef.current = partnerReaction.id;
    haptic("bump");
    launchSpark(partnerReaction.emoji, "right");
    showPeek({
      color: partner.color,
      mood: moodForReaction(partnerReaction.emoji),
      side: "right",
      label: partner.name,
      bubble: partnerReaction.emoji,
    });
  }, [partnerReaction, id, partner, launchSpark, showPeek]);

  // Refs for use inside foliate's event listeners (registered once per book)
  const locRef = useRef<Loc | null>(null);
  const lastFractionRef = useRef<number | null>(null);
  const maxRef = useRef(0);
  const pagesRef = useRef(0);
  const finishedRef = useRef<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const annTapAt = useRef(0);
  const byCfiRef = useRef(new Map<string, Annotation[]>());
  const visibleRef = useRef<Annotation[]>([]);
  const drawnRef = useRef(new Map<string, string>());
  const partnerHereRef = useRef(false);
  const prefsRef = useRef(prefs);
  const meRef = useRef(me);
  const partnerRef = useRef(partner);
  const toastRef = useRef(toast);
  const colorOfRef = useRef(colorOf);
  useEffect(() => {
    prefsRef.current = prefs;
    meRef.current = me;
    partnerRef.current = partner;
    toastRef.current = toast;
    colorOfRef.current = colorOf;
    listenOpenRef.current = listenOpen;
    listenSpansRef.current = listenSpans;
    modalOpenRef.current =
      panel !== null ||
      composer ||
      !!openCfi ||
      !!editingSticky ||
      !!draftStickyPos ||
      !!cardFor ||
      finishedCelebration;
  });

  const offline = useOffline();
  const partnerHere = !!partner && partnerActivity?.bookId === id;
  const partnerFollowingMe = partnerHere && !!partnerActivity?.following;
  useEffect(() => {
    partnerHereRef.current = partnerHere;
  }, [partnerHere]);

  // Where the partner is: live position if they're reading now, otherwise their last saved spot.
  const partnerPos: Loc | null =
    partnerLive?.bookId === id
      ? { cfi: partnerLive.cfi, fraction: partnerLive.fraction, chapter: partnerLive.chapter }
      : partnerProg?.cfi
        ? { cfi: partnerProg.cfi, fraction: partnerProg.fraction, chapter: partnerProg.chapter }
        : null;
  const partnerPosRef = useRef(partnerPos);
  useEffect(() => {
    partnerPosRef.current = partnerPos;
  });

  // ---- Saving my place --------------------------------------------------------
  const onPagesLogged = useCallback(
    async (total: number | null, turned: number) => {
      if (total === null) return;
      const before = total - turned;
      // Celebrate the moment today's reading counts
      if (
        before < PAGES_PER_DAY &&
        total >= PAGES_PER_DAY &&
        meRef.current
      ) {
        haptic("success");
        launchSpark("🍋", "right");
        const since = addDays(localDay(), -400);
        const { data } = await supabase
          .from("reading_days")
          .select("reader_id,day,pages")
          .gte("day", since);
        const partnerId = partnerRef.current?.id ?? null;
        const s = computeStreak(data ?? [], meRef.current.id, partnerId);
        const grew = partnerId ? s.partnerToday : s.meToday;
        showPeek({
          color: meRef.current.color,
          mood: "happy",
          side: "left",
          label: meRef.current.name,
          bubble: grew ? `Day ${s.current}` : "Today’s pages ✓",
        });
        toastRef.current(
          grew
            ? `The tree grew · Day ${s.current}`
            : "Today’s pages ✓",
        );
      }
    },
    [launchSpark, showPeek],
  );

  const saveNow = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const l = locRef.current;
    const meNow = meRef.current;
    if (!l || !meNow) return;
    if (!finishedRef.current && l.fraction >= 0.99) {
      finishedRef.current = new Date().toISOString();
      haptic("success");
      setFinishedCelebration(true);
    }
    const turned = pagesRef.current;
    pagesRef.current = 0;
    if (turned > 0) logPages(turned).then((total) => onPagesLogged(total, turned));
    await saveProgress({
      reader_id: meNow.id,
      book_id: id,
      cfi: l.cfi,
      fraction: l.fraction,
      max_fraction: maxRef.current,
      chapter: l.chapter,
      finished_at: finishedRef.current,
      updated_at: new Date().toISOString(),
    });
  }, [id, onPagesLogged]);

  const clearTtsHighlight = useCallback(() => {
    const prev = ttsCfiRef.current;
    ttsCfiRef.current = null;
    if (prev && !byCfiRef.current.has(prev)) {
      viewRef.current?.deleteAnnotation?.({ value: prev }).catch?.(() => {});
    }
  }, []);

  const startListenFrom = useCallback(
    (startRange?: Range | null, fallbackText = false): boolean => {
      const view = viewRef.current;
      const content = view?.renderer?.getContents?.()?.[0] as { doc?: Document; index?: number } | undefined;
      const doc = content?.doc;
      const sectionIndex = typeof content?.index === "number" ? content.index : (view?.lastLocation?.index ?? 0);
      const targetRange = startRange ?? (view?.lastLocation?.range as Range | undefined) ?? null;
      const spans = extractChapterSpans(view, doc, sectionIndex, targetRange);
      if (spans.length === 0) {
        if (!fallbackText) return false;
        const plain = extractChapterTextFrom(doc, targetRange);
        if (!plain) return false;
        setListenSpans([{ text: plain, cfi: locRef.current?.cfi ?? "" }]);
      } else {
        setListenSpans(spans);
      }
      clearTtsHighlight();
      setListenSession((s) => s + 1);
      setListenOpen(true);
      return true;
    },
    [clearTtsHighlight],
  );

  const startListenFromRef = useRef(startListenFrom);
  useEffect(() => {
    startListenFromRef.current = startListenFrom;
  }, [startListenFrom]);

  // Cleanup live TTS highlight on unmount
  useEffect(() => {
    return () => {
      if (manualTurnSyncTimer.current) clearTimeout(manualTurnSyncTimer.current);
      clearTtsHighlight();
    };
  }, [clearTtsHighlight]);

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(saveNow, 1500);
  }, [saveNow]);

  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === "hidden" && saveTimer.current) saveNow();
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [saveNow]);

  // ---- Open the book ---------------------------------------------------------
  useEffect(() => {
    if (!me || !partner) return;
    let cancelled = false;
    let view: any = null;

    // Start the slow parts right away; preload paginator + epub in parallel to avoid import waterfall
    const cachedFile = cachedBookFile(id);
    const engine = Promise.all([
      import("foliate-js/view.js"),
      import("foliate-js/overlayer.js"),
      import("foliate-js/paginator.js"),
      import("foliate-js/epub.js"),
    ]);
    engine.catch(() => {}); // a failure is reported when it's awaited below
    cfiSectionCacheRef.current = new Map();
    milestonesHitRef.current = new Set();
    caughtUpPartnerRef.current = false;
    prevChapterRef.current = null;

    (async () => {
      try {
        // Hydrate bookmarks, annotations, stickies & doodles in parallel WITHOUT blocking page 1!
        supabase
          .from("bookmarks")
          .select("*")
          .eq("book_id", id)
          .eq("reader_id", me.id)
          .order("fraction")
          .then(
            ({ data }) =>
              !cancelled && setBookmarks((data ?? []) as Bookmark[]),
          );
        supabase
          .from("annotations")
          .select("*")
          .eq("book_id", id)
          .order("fraction")
          .then(({ data }) => {
            if (cancelled) return;
            const annList = enrichAnnotations((data ?? []) as Annotation[]);
            setAnns(annList);
            if (annList.length) {
              supabase
                .from("replies")
                .select("*")
                .in("annotation_id", annList.map((x) => x.id))
                .order("created_at")
                .then(
                  ({ data: repData }) => !cancelled && setReplies((repData ?? []) as Reply[]),
                );
            }
          });
        loadStickyNotes({ bookId: id })
          .then((st) => !cancelled && setStickies(st))
          .catch(() => {});
        loadPageDoodles({ bookId: id })
          .then((dd) => !cancelled && setDoodles(dd))
          .catch(() => {});

        // Critical path for first page: ONLY book metadata + reading progress + file + engine
        const [b, progs] = await Promise.all([
          supabase.from("books").select("*").eq("id", id).single(),
          supabase.from("progress").select("*").eq("book_id", id),
        ]);
        if (!b.data) throw new Error("This book isn’t on your shelf anymore.");
        if (cancelled) return;
        const mine = (progs.data ?? []).find(
          (p: Progress) => p.reader_id === me.id,
        ) as Progress | undefined;
        const theirs = (progs.data ?? []).find(
          (p: Progress) => p.reader_id === partner.id,
        ) as Progress | undefined;
        setBook(b.data as Book);
        setPartnerProg(theirs ?? null);
        maxRef.current = mine?.max_fraction ?? 0;
        finishedRef.current = mine?.finished_at ?? null;
        setMaxFraction(maxRef.current);

        // Compute comeback gap before updating last-opened timestamp
        const nowOpen = Date.now();
        const prevLocalOpen = getBookLastOpened(id);
        const prevRemoteOpen = mine?.updated_at ? new Date(mine.updated_at).getTime() : null;
        const prevVisited =
          prevLocalOpen && prevRemoteOpen
            ? Math.max(prevLocalOpen, prevRemoteOpen)
            : (prevLocalOpen ?? prevRemoteOpen);
        const returningAfterPause =
          !joinOnOpen &&
          !openAt &&
          shouldShowRecap(prevVisited, nowOpen, mine?.fraction ?? 0);
        if (returningAfterPause && prevVisited !== null) {
          setRecapGapMs(nowOpen - prevVisited);
        }
        markBookOpened(id, nowOpen);

        const file = await loadBookFile(id, b.data.file_path, cachedFile).catch(
          (e) => {
            throw isOffline()
              ? new Error("This book isn’t on your phone yet. Open it once with internet.")
              : e;
          },
        );
        const [, { Overlayer }] = await engine;
        if (cancelled || !hostRef.current) return;

        view = document.createElement("foliate-view");
        view.style.cssText = "display:block;width:100%;height:100%";
        hostRef.current.append(view);
        viewRef.current = view;
        await view.open(file);
        if (cancelled) return;

        const r = view.renderer;
        r.setAttribute("flow", prefsRef.current.flow ?? "paginated");
        r.setAttribute("margin", "44px");
        r.setAttribute("gap", "7%");
        r.setAttribute("max-inline-size", "680px");
        r.setAttribute("max-column-count", "2");
        if ((prefsRef.current.transition ?? "slide") === "slide") {
          r.setAttribute("animated", "");
        } else {
          r.removeAttribute("animated");
        }
        r.setStyles?.(bookCSS(prefsRef.current));

        view.addEventListener("relocate", (e: CustomEvent) => {
          const { fraction, cfi, tocItem, time } = e.detail;
          const chapter = tocItem?.label?.trim() || null;
          const l: Loc = {
            cfi,
            fraction,
            chapter,
            sectionMin: typeof time?.section === "number" ? time.section : null,
            totalMin: typeof time?.total === "number" ? time.total : null,
          };
          locRef.current = l;
          setLoc(l);
          // Reading page by page moves your "read up to here" mark. Big jumps (slider, jumping
          // to your partner) don't, so you don't see their notes on pages you skipped.
          const last = lastFractionRef.current;
          const isStep = last !== null && fraction !== last && Math.abs(fraction - last) < 0.02;
          const isForwardStep = isStep && fraction > last;
          const now = Date.now();
          lastActivityAtRef.current = now;
          if (last !== null && fraction !== last) {
            setShowRecap(false);
            const flowMode: ReadingFlow = prefsRef.current.flow ?? "paginated";
            const transitionMode: PageTransition = prefsRef.current.transition ?? "slide";
            if (flowMode === "paginated") {
              if (transitionMode === "fade") {
                playPageTransition(hostRef.current, transitionMode);
              } else if (transitionMode === "slide" && isStep) {
                playPageTurnShadow(
                  hostRef.current,
                  fraction > last ? "next" : "prev",
                  prefsRef.current.theme === "night",
                );
              }
            }
            // If the user manually turns a page while Listen-Along is active, sync the voice to the new page
            if (listenOpenRef.current && !ttsNavigatingRef.current) {
              if (manualTurnSyncTimer.current) clearTimeout(manualTurnSyncTimer.current);
              manualTurnSyncTimer.current = setTimeout(() => {
                if (listenOpenRef.current && !ttsNavigatingRef.current) {
                  startListenFromRef.current(null, true);
                }
              }, 160);
            }
          }
          if (isStep) {
            if (lastTurnAtRef.current !== null) {
              paceSecRef.current = updateReadingPace(paceSecRef.current, (now - lastTurnAtRef.current) / 1000);
            }
            lastTurnAtRef.current = now;
            if (ambienceRef.current.pageSound) audioRef.current?.playPageWhisper();
          } else if (lastTurnAtRef.current === null) {
            lastTurnAtRef.current = now;
          }
          // A forward page turn counts toward today's reading streak & session counter
          if (isForwardStep) {
            pagesRef.current++;
            setSessionPages((n) => n + 1);
          }
          if (isForwardStep && fraction > maxRef.current) {
            maxRef.current = fraction;
            setMaxFraction(fraction);
          }
          // Swiping turns pages without a tap: give those a tick too (Android)
          if (isStep && sinceLastHaptic() > 500) {
            haptic("tick");
          }
          if (isStep) pageTurns.current++;

          // Fun reading moments on genuine forward page turns: milestones, partner catch-up & chapter transitions
          if (isForwardStep) {
            const m = detectMilestone(last, fraction, milestonesHitRef.current);
            if (m) {
              milestonesHitRef.current.add(m);
              const info = milestoneInfo(m);
              haptic("success");
              launchSpark("🍋", "right");
              showBanner(info.subtitle, info.title);
              if (meRef.current) {
                showPeek({
                  color: meRef.current.color,
                  mood: info.mood,
                  side: "left",
                  label: meRef.current.name,
                  bubble: info.badge,
                });
              }
            } else if (
              !caughtUpPartnerRef.current &&
              partnerRef.current &&
              didCatchUpToPartner(last, fraction, partnerPosRef.current?.fraction)
            ) {
              caughtUpPartnerRef.current = true;
              haptic("bump");
              launchSpark("💛", "right");
              showPeek({
                color: partnerRef.current.color,
                mood: "love",
                side: "right",
                label: partnerRef.current.name,
                bubble: "Caught up!",
              });
              showBanner("Reading together", `You caught up with ${partnerRef.current.name}!`);
            } else if (chapter && prevChapterRef.current && chapter !== prevChapterRef.current) {
              const nextRitual = recordRitualChapter();
              setTodayRitual(nextRitual);
              celebrateRitualIfJustCompleted(nextRitual);
              const meta = formatMinutesLeft(l.sectionMin) ?? pct(fraction);
              showBanner("New chapter", chapter, meta);
            }
          }
          if (chapter) prevChapterRef.current = chapter;

          lastFractionRef.current = fraction;
          scheduleSave();
          if (partnerHereRef.current) sendPosition({ bookId: id, cfi: l.cfi, fraction: l.fraction, chapter: l.chapter });
          // After a jump, offer "back" until you've read a few pages in the new spot
          if (returnTurns.current !== null && isStep) {
            returnTurns.current++;
            if (returnTurns.current >= 3) {
              returnTurns.current = null;
              setReturnTo(null);
            }
          }
        });

        view.addEventListener("load", (e: CustomEvent) => {
          const { doc, index } = e.detail as { doc: Document; index: number };
          let selTimer: ReturnType<typeof setTimeout> | null = null;
          doc.addEventListener("selectionchange", () => {
            if (selTimer) clearTimeout(selTimer);
            selTimer = setTimeout(() => {
              const sel = doc.getSelection();
              const text = sel?.toString().trim() ?? "";
              if (!sel || sel.isCollapsed || !text || sel.rangeCount === 0) {
                setSelection((s) => (s && s.index === index ? null : s));
              } else {
                setSelection((prev) => {
                  if (!prev) haptic("tap");
                  return { index, range: sel.getRangeAt(0).cloneRange(), text };
                });
                setChrome(false);
              }
            }, 250);
          });
          let swipeStart: { x: number; y: number; t: number; cfi: string | null } | null = null;
          let swipeFallbackTimer: ReturnType<typeof setTimeout> | null = null;
          doc.addEventListener(
            "touchstart",
            (ev: TouchEvent) => {
              if (swipeFallbackTimer) {
                clearTimeout(swipeFallbackTimer);
                swipeFallbackTimer = null;
              }
              if (studioActiveRef.current || ev.touches.length !== 1) {
                swipeStart = null;
                return;
              }
              const sel = doc.getSelection();
              if (sel && !sel.isCollapsed) {
                swipeStart = null;
                return;
              }
              const t = ev.touches[0];
              const frame = doc.defaultView?.frameElement as HTMLElement | null;
              const rect = frame?.getBoundingClientRect();
              swipeStart = {
                x: (rect?.left ?? 0) + t.clientX,
                y: (rect?.top ?? 0) + t.clientY,
                t: Date.now(),
                cfi: locRef.current?.cfi ?? null,
              };
            },
            { passive: true },
          );
          doc.addEventListener(
            "touchcancel",
            () => {
              swipeStart = null;
            },
            { passive: true },
          );
          doc.addEventListener(
            "touchend",
            (ev: TouchEvent) => {
              const start = swipeStart;
              swipeStart = null;
              if (!start || studioActiveRef.current || ev.changedTouches.length === 0) return;
              const sel = doc.getSelection();
              if (sel && !sel.isCollapsed) return;
              const t = ev.changedTouches[0];
              const frame = doc.defaultView?.frameElement as HTMLElement | null;
              const rect = frame?.getBoundingClientRect();
              const endX = (rect?.left ?? 0) + t.clientX;
              const endY = (rect?.top ?? 0) + t.clientY;
              const dir = resolvePageSwipe({
                startX: start.x,
                startY: start.y,
                endX,
                endY,
                dt: Date.now() - start.t,
                viewportWidth: window.innerWidth,
              });
              if (!dir) return;
              lastSwipeAtRef.current = Date.now();
              const turn = () => {
                haptic("tick");
                if (dir === "next") view.goRight();
                else view.goLeft();
              };
              if ((prefsRef.current.transition ?? "slide") !== "slide") {
                turn();
              } else {
                // In slide mode, foliate's built-in snap may already turn the page.
                // If it snapped back (or skipped snap on mobile viewport scale quirks), complete the turn.
                const beforeCfi = start.cfi;
                swipeFallbackTimer = setTimeout(() => {
                  swipeFallbackTimer = null;
                  if ((locRef.current?.cfi ?? null) === beforeCfi) {
                    turn();
                  }
                }, 90);
              }
            },
            { passive: true },
          );
          doc.addEventListener("click", (ev: MouseEvent) => {
            if (Date.now() - lastSwipeAtRef.current < 400) return;
            const sel = doc.getSelection();
            if (sel && !sel.isCollapsed) return;
            if ((ev.target as Element)?.closest?.("a[href]")) return;
            if (dictModeRef.current || ev.altKey) {
              const hit = extractWordAtPoint(doc, ev.clientX, ev.clientY);
              if (hit) {
                ev.preventDefault();
                haptic("tap");
                setDictTarget({
                  word: hit.word,
                  context: hit.context,
                  bookId: id,
                  cfi: locRef.current?.cfi ?? null,
                });
                return;
              }
              if (dictModeRef.current) return;
            }
            const frame = doc.defaultView?.frameElement as HTMLElement | null;
            const x = (frame?.getBoundingClientRect().left ?? 0) + ev.clientX;
            // Haptics must play inside the tap itself (iPhone only allows it then)
            const side =
              x < window.innerWidth * 0.28 || x > window.innerWidth * 0.72;
            if (side) haptic("tick");
            setTimeout(() => {
              if (Date.now() - annTapAt.current < 500) return;
              const w = window.innerWidth;
              if (x < w * 0.28) view.goLeft();
              else if (x > w * 0.72) view.goRight();
              else setChrome((c) => !c);
            }, 0);
          });
          doc.addEventListener("keydown", onKey);
        });

        // Section-scoped overlay hydration: only add unique CFIs belonging to the loaded section
        view.addEventListener("create-overlay", (e: CustomEvent) => {
          const sectionIndex = e.detail?.index as number | undefined;
          const cache = cfiSectionCacheRef.current;
          for (const cfi of byCfiRef.current.keys()) {
            if (typeof sectionIndex === "number") {
              let idx = cache.get(cfi);
              if (idx === undefined) {
                try {
                  const res = view.resolveCFI(cfi);
                  if (typeof res?.index === "number") {
                    const resolvedIdx: number = res.index;
                    idx = resolvedIdx;
                    cache.set(cfi, resolvedIdx);
                  }
                } catch {}
              }
              if (idx !== undefined && idx !== sectionIndex) continue;
            }
            view.addAnnotation({ value: cfi }).catch?.(() => {});
          }
        });
        view.addEventListener("draw-annotation", (e: CustomEvent) => {
          const { draw, annotation } = e.detail;
          const isTts = ttsCfiRef.current === annotation.value;
          const owner = byCfiRef.current.get(annotation.value)?.[0];
          if (isTts && !owner) {
            draw(Overlayer.highlight, { color: "#F5CB2E" });
            return;
          }
          const color = owner ? resolveHighlightColor(owner.color, colorOfRef.current(owner.reader_id)) : "#F5CB2E";
          const style = resolveHighlightStyle(owner?.style);
          const fn =
            style === "underline"
              ? Overlayer.underline
              : style === "squiggly"
                ? Overlayer.squiggly
                : style === "strikethrough"
                  ? Overlayer.strikethrough
                  : Overlayer.highlight;
          draw(fn, { color, width: style === "highlight" ? undefined : 2.5 });
        });
        view.addEventListener("show-annotation", (e: CustomEvent) => {
          if (e.detail.value === ttsCfiRef.current && !byCfiRef.current.has(e.detail.value)) return;
          annTapAt.current = Date.now();
          setOpenCfi(e.detail.value);
          setChrome(false);
        });

        setToc((view.book.toc ?? []) as TocItem[]);
        // First time in this book: skip the cover, license and contents, start at chapter one.
        const start =
          openAt ??
          (joinOnOpen && theirs?.cfi ? theirs.cfi : mine?.cfi) ??
          findStoryStart((view.book.toc ?? []) as TocItem[], b.data.title);
        await view.init({ lastLocation: start, showTextStart: !start });
        if (cancelled) return;
        setStatus("ready");
        if (!localStorage.getItem("lemon-tip-reader")) setShowTip(true);
        else if (returningAfterPause) setShowRecap(true);
        if (joinOnOpen) toast(`On ${partner.name}’s page`);
      } catch (err) {
        if (cancelled) return;
        console.error(err);
        setErrorMsg((err as Error).message || "Couldn’t open this book.");
        setStatus("error");
      }
    })();

    function onKey(e: KeyboardEvent) {
      if (isTypingTarget(e.target) || modalOpenRef.current) return;
      if (e.key === "Escape") {
        setChrome(false);
        setStudioActive(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        viewRef.current?.goLeft();
      } else if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        viewRef.current?.goRight();
      } else if (e.key === " ") {
        e.preventDefault();
        if (e.shiftKey) viewRef.current?.goLeft();
        else viewRef.current?.goRight();
      }
    }
    window.addEventListener("keydown", onKey);

    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKey);
      if (saveTimer.current) saveNow();
      drawnRef.current = new Map();
      view?.close?.();
      view?.remove();
      if (viewRef.current === view) viewRef.current = null;
    };
    // Only re-open when the book or the people change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, me?.id, partner?.id]);

  // ---- Theme ----------------------------------------------------------------
  const theme = THEMES[prefs.theme] ?? THEMES.paper;
  const g = prefs.theme === "night" ? readerGlassDark : readerGlass;
  useEffect(() => {
    const view = viewRef.current;
    if (status !== "ready" || !view) return;
    view.renderer.setStyles?.(bookCSS(prefs));
    view.renderer.setAttribute("flow", prefs.flow ?? "paginated");
    if ((prefs.transition ?? "slide") === "slide" && (prefs.flow ?? "paginated") === "paginated") {
      view.renderer.setAttribute("animated", "");
    } else {
      view.renderer.removeAttribute("animated");
    }
    const night = prefs.theme === "night";
    view.style.setProperty("--overlayer-highlight-opacity", night ? "0.32" : "0.42");
    view.style.setProperty("--overlayer-highlight-blend-mode", night ? "normal" : "multiply");
    return applyReaderChromeBg(theme.bg);
  }, [prefs, status, theme.bg]);

  // ---- Live: tell my partner I'm here, and follow them if asked --------------
  useEffect(() => {
    setActivity({ bookId: id, following });
  }, [id, following, setActivity]);
  useEffect(
    () => () => setActivity({ bookId: null, following: false }),
    [setActivity],
  );

  const wasHere = useRef(false);
  const greeted = useRef(false);
  useEffect(() => {
    if (partnerHere && !wasHere.current && partner) {
      if (locRef.current) sendPosition({ bookId: id, ...locRef.current });
      // Say hello once per session; the live pill shows the rest.
      if (status === "ready" && !greeted.current) {
        greeted.current = true;
        toast(`${partner.name} joined`);
        haptic("bump");
      }
    }
    if (!partnerHere && wasHere.current) setFollowing(false);
    wasHere.current = partnerHere;
  }, [partnerHere, partner, id, sendPosition, status, toast]);

  useEffect(() => {
    if (
      following &&
      partnerLive?.bookId === id &&
      partnerLive.cfi !== locRef.current?.cfi
    ) {
      viewRef.current?.goTo(partnerLive.cfi);
    }
  }, [following, partnerLive, id]);

  // ---- Notes and highlights (live from Supabase) -----------------------------
  useEffect(() => {
    if (!me || !partner) return;
    const ch = supabase
      .channel(`book:${id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "annotations",
          filter: `book_id=eq.${id}`,
        },
        ({ new: a }) => {
          const ann = enrichAnnotation(a as Annotation);
          setAnns((all) => [
            ...all.filter((x) => x.id !== ann.id),
            ann,
          ]);
          if (
            ann.reader_id === partner.id &&
            onPage(ann.cfi, locRef.current?.cfi)
          ) {
            // On the page you're reading: their bot peeks in instead of a message
            markSeen([ann.id]);
            showPeek({ color: partner.color, mood: ann.note ? "love" : "happy", side: "right", label: partner.name });
            haptic("bump");
          } else if (
            ann.reader_id === partner.id &&
            ann.fraction <=
              Math.max(maxRef.current, locRef.current?.fraction ?? 0) +
                SPOILER_SLACK
          ) {
            toast(
              `${partner.name} ${ann.note ? "left a note" : "highlighted something"}${ann.emoji ? ` ${ann.emoji}` : ""}`,
            );
            haptic("bump");
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "annotations",
          filter: `book_id=eq.${id}`,
        },
        ({ new: a }) =>
          setAnns((all) =>
            all.map((x) => (x.id === a.id ? enrichAnnotation(a as Annotation) : x)),
          ),
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "annotations" },
        ({ old }) => setAnns((all) => all.filter((x) => x.id !== old.id)),
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "replies" },
        ({ new: r }) =>
          setReplies((all) => [
            ...all.filter((x) => x.id !== r.id),
            r as Reply,
          ]),
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "replies" },
        ({ old }) => setReplies((all) => all.filter((x) => x.id !== old.id)),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "sticky_notes",
          filter: `book_id=eq.${id}`,
        },
        (e) => {
          if (e.eventType === "DELETE") {
            setStickies((all) => all.filter((x) => x.id !== (e.old as { id: string }).id));
          } else {
            const s = e.new as StickyNote;
            setStickies((all) => [s, ...all.filter((x) => x.id !== s.id)]);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "page_doodles",
          filter: `book_id=eq.${id}`,
        },
        (e) => {
          if (e.eventType === "DELETE") {
            setDoodles((all) => all.filter((x) => x.id !== (e.old as { id: string }).id));
          } else {
            const d = e.new as PageDoodle;
            setDoodles((all) => [...all.filter((x) => x.id !== d.id), d]);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "progress",
          filter: `book_id=eq.${id}`,
        },
        ({ new: p }) => {
          if ((p as Progress)?.reader_id === partner.id) setPartnerProg(p as Progress);
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [id, me, partner, toast, showPeek]);

  // Partner notes show up to whichever is further: what you've read, or the page you're on now.
  const seenUpTo = Math.max(maxFraction, loc?.fraction ?? 0);
  const visible = useMemo(() => visibleAnnotations(anns, me?.id, seenUpTo, SPOILER_SLACK), [anns, seenUpTo, me?.id]);
  const visibleStickies = useMemo(
    () => stickies.filter((s) => s.reader_id === me?.id || s.fraction <= seenUpTo + SPOILER_SLACK),
    [stickies, seenUpTo, me?.id],
  );
  const visibleDoodles = useMemo(
    () => doodles.filter((d) => d.reader_id === me?.id || d.fraction <= seenUpTo + SPOILER_SLACK),
    [doodles, seenUpTo, me?.id],
  );
  const lockedCount = anns.length - visible.length;
  // `visible` is a new list on every page turn (your read-up-to mark moves),
  // so redraw highlights only when the notes in it actually change.
  const visibleKey = useMemo(
    () => `${visibleAnnotationsKey(visible)}|${visible.map((a) => `${a.color ?? ""}:${a.style ?? ""}`).join(",")}`,
    [visible],
  );

  const byCfi = useMemo(() => groupBy(visible, (a) => a.cfi), [visible]);
  const repliesByAnnId = useMemo(() => groupBy(replies, (r) => r.annotation_id), [replies]);
  const replyCountByAnnId = useMemo(() => countBy(replies, (r) => r.annotation_id), [replies]);

  useEffect(() => {
    byCfiRef.current = byCfi;
    visibleRef.current = visible;
  }, [byCfi, visible]);

  useEffect(() => {
    const view = viewRef.current;
    if (status !== "ready" || !view) return;
    const prev = drawnRef.current;
    const next = new Map<string, string>();
    for (const [cfi, list] of byCfiRef.current) {
      // Signature tracks owner, count, color, and style so we only redraw CFIs that actually changed
      const sig = `${list[0].reader_id}:${list.length}:${list[0].color ?? ""}:${list[0].style ?? ""}`;
      next.set(cfi, sig);
      if (prev.get(cfi) !== sig) {
        view.addAnnotation({ value: cfi }).catch?.(() => {});
      }
    }
    for (const cfi of prev.keys()) {
      if (!next.has(cfi)) {
        view.deleteAnnotation({ value: cfi }).catch?.(() => {});
      }
    }
    drawnRef.current = next;
  }, [visibleKey, status]);

  // ---- Actions ---------------------------------------------------------------
  async function createAnnotation({
    note,
    emoji,
    color = hlColor,
    style = hlStyle,
    tags,
    doodle,
  }: {
    note?: string;
    emoji?: string;
    color?: string;
    style?: HighlightStyle;
    tags?: string[];
    doodle?: InkStroke[];
  }) {
    haptic("success");
    const view = viewRef.current;
    const s = selection;
    if (!view || !s || !me) return;
    const row = {
      book_id: id,
      reader_id: me.id,
      cfi: view.getCFI(s.index, s.range),
      fraction: rangeFraction(view, s.index, s.range),
      quote: s.text.slice(0, 2000),
      note: note?.trim() || null,
      emoji: emoji ?? null,
      chapter: locRef.current?.chapter ?? null,
    };
    view.deselect();
    setSelection(null);
    setComposer(false);
    const { data, error } = await insertAnnotationResilient<Annotation>(row, {
      color,
      style,
      tags: tags?.length ? tags : null,
      doodle: doodle?.length ? doodle : null,
    });
    if (error || !data)
      return toast(isOffline() ? "You’re offline. Try again when connected." : "Couldn’t save");
    setAnns((all) => [
      ...all.filter((x) => x.id !== data.id),
      data,
    ]);
    // Warm gift feedback when leaving a note ahead of your partner's current spot
    const partnerFrac = partnerPosRef.current?.fraction;
    if (
      partnerRef.current &&
      (row.note || row.emoji) &&
      partnerFrac !== undefined &&
      row.fraction > partnerFrac + SPOILER_SLACK
    ) {
      toast(`Locked until ${partnerRef.current.name} reaches ${pct(row.fraction)}`);
    }
  }

  // Bookmarks, stickies, and doodles on the page you're looking at — precompute page CFI range once per turn
  const pageCfi = loc?.cfi;
  const pageRange = useMemo(() => makePageRange(pageCfi), [pageCfi]);
  const currentPageKey = pageRange?.start ?? pageCfi ?? "";

  const pageStickies = useMemo(
    () => (pageRange ? visibleStickies.filter((s) => isCfiInPageRange(s.cfi, pageRange)) : []),
    [visibleStickies, pageRange],
  );
  const { mine: pageMyStrokes, partner: pagePartnerStrokes } = useMemo(
    () => splitPageDoodles(visibleDoodles, me?.id, pageRange),
    [visibleDoodles, me?.id, pageRange],
  );
  const trackMarkers = useMemo(
    () => buildTrackMarkers(anns, stickies, me?.id, seenUpTo, colorOf),
    [anns, stickies, me?.id, seenUpTo, colorOf],
  );
  const waitingPartner = useMemo(
    () => countWaitingPartnerNotes(anns, stickies, me?.id, seenUpTo),
    [anns, stickies, me?.id, seenUpTo],
  );
  const memoryAnchor = useMemo(
    () => pickMemoryAnchor(visible, visibleStickies, bookmarks, me?.id),
    [visible, visibleStickies, bookmarks, me?.id],
  );

  // Full-text book search powered by foliate-js
  const runBookSearch = useCallback(async (rawQuery: string) => {
    const view = viewRef.current;
    const q = rawQuery.trim();
    const runId = ++searchRunRef.current;
    if (!view || q.length < 2) {
      view?.clearSearch?.();
      setBookSearchHits([]);
      setBookSearching(false);
      setBookSearchPct(0);
      return;
    }
    setBookSearching(true);
    setBookSearchHits([]);
    setBookSearchPct(0);
    const groups: SearchGroup[] = [];
    try {
      for await (const res of view.search({ query: q })) {
        if (searchRunRef.current !== runId) return;
        if (res === "done") break;
        if (typeof res?.progress === "number") {
          setBookSearchPct(res.progress);
        } else if (res?.subitems?.length) {
          groups.push({ label: res.label || "Match", subitems: res.subitems.slice(0, 12) });
          setBookSearchHits([...groups]);
          if (groups.length >= 25) break;
        }
      }
    } catch {
      // ignore search cancellation
    } finally {
      if (searchRunRef.current === runId) {
        setBookSearching(false);
        setBookSearchPct(1);
      }
    }
  }, []);

  const commitBookStrokes = useCallback(
    (cfi: string, fraction: number, nextStrokes: InkStroke[], recordHistory = true) => {
      if (!me || !cfi) return;
      const existing = doodlesRef.current.find(
        (d) => d.reader_id === me.id && (d.cfi === cfi || (locRef.current?.cfi && d.cfi && onPage(d.cfi, locRef.current.cfi))),
      );
      const targetCfi = existing?.cfi ?? cfi;
      if (recordHistory) {
        setUndoStack((u) => [...u.slice(-24), { cfi: targetCfi, fraction, strokes: existing?.strokes ?? [] }]);
        setRedoStack([]);
      }
      if (nextStrokes.length === 0) {
        setDoodles((all) => all.filter((d) => !(d.reader_id === me.id && d.cfi === targetCfi)));
      } else {
        const optimistic: PageDoodle = existing
          ? { ...existing, strokes: nextStrokes, updated_at: new Date().toISOString() }
          : {
              id: `temp-${targetCfi}`,
              reader_id: me.id,
              book_id: id,
              paper_id: null,
              cfi: targetCfi,
              page: null,
              fraction,
              strokes: nextStrokes,
              updated_at: new Date().toISOString(),
            };
        setDoodles((all) => [
          ...all.filter((d) => !(d.reader_id === me.id && d.cfi === targetCfi)),
          optimistic,
        ]);
      }
      upsertPageDoodle({
        id: existing && !existing.id.startsWith("temp-") ? existing.id : undefined,
        reader_id: me.id,
        book_id: id,
        cfi: targetCfi,
        fraction,
        strokes: nextStrokes,
      }).then((saved) => {
        if (!saved) return;
        setDoodles((all) => [
          ...all.filter((d) => !(d.reader_id === me.id && d.cfi === targetCfi) && d.id !== saved.id),
          saved,
        ]);
      });
    },
    [id, me],
  );

  const handleBookUndo = useCallback(() => {
    if (!undoStack.length || !me) return;
    const prev = undoStack[undoStack.length - 1];
    const current = doodlesRef.current.find((d) => d.reader_id === me.id && d.cfi === prev.cfi);
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, { cfi: prev.cfi, fraction: prev.fraction, strokes: current?.strokes ?? [] }]);
    commitBookStrokes(prev.cfi, prev.fraction, prev.strokes, false);
  }, [undoStack, me, commitBookStrokes]);

  const handleBookRedo = useCallback(() => {
    if (!redoStack.length || !me) return;
    const next = redoStack[redoStack.length - 1];
    const current = doodlesRef.current.find((d) => d.reader_id === me.id && d.cfi === next.cfi);
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, { cfi: next.cfi, fraction: next.fraction, strokes: current?.strokes ?? [] }]);
    commitBookStrokes(next.cfi, next.fraction, next.strokes, false);
  }, [redoStack, me, commitBookStrokes]);

  const totalNotesBadge = visible.length + visibleStickies.length;
  const notesQ = notesQuery.trim().toLowerCase();
  const filteredAnns = useMemo(
    () =>
      visible.filter(
        (a) =>
          !notesQ ||
          a.quote.toLowerCase().includes(notesQ) ||
          (a.note ?? "").toLowerCase().includes(notesQ) ||
          (a.tags ?? []).some((t) => t.toLowerCase().includes(notesQ)),
      ),
    [visible, notesQ],
  );
  const filteredStickies = useMemo(
    () => visibleStickies.filter((s) => !notesQ || s.body.toLowerCase().includes(notesQ)),
    [visibleStickies, notesQ],
  );

  const exportMarkdown = () => {
    if (!book) return;
    const md = formatNotesAsMarkdown({
      title: book.title,
      subtitle: book.author,
      highlights: visible.map((a) => ({
        quote: a.quote,
        note: a.note,
        emoji: a.emoji,
        tags: a.tags,
        where: a.chapter ?? pct(a.fraction),
        author: nameOf(a.reader_id),
        doodle: a.doodle,
      })),
      stickies: visibleStickies.map((s) => ({
        body: s.body,
        emoji: s.emoji,
        where: pct(s.fraction),
        author: nameOf(s.reader_id),
        doodle: s.doodle,
      })),
    });
    navigator.clipboard?.writeText(md);
    haptic("success");
    toast("Copied notes as Markdown");
  };
  const pageBookmarks = useMemo(() => {
    if (!pageRange) return [];
    return bookmarks.filter((b) => isCfiInPageRange(b.cfi, pageRange));
  }, [pageRange, bookmarks]);

  // Reaching a note they left: your bot gets heart eyes (once per note)
  useEffect(() => {
    if (status !== "ready" || !pageRange || !partner || !me || showTip) return;
    const fresh = visible.filter(
      (a) =>
        a.reader_id === partner.id &&
        (a.note || a.emoji) &&
        !seen().has(a.id) &&
        isCfiInPageRange(a.cfi, pageRange),
    );
    if (!fresh.length) return;
    markSeen(fresh.map((a) => a.id));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a reaction to arriving on a page
    showPeek({ color: me.color, mood: "love", side: "left", label: me.name, bubble: fresh[0].emoji ?? "💛" });
  }, [pageRange, visible, status, partner, me, showTip, showPeek]);

  // Late at night, after a few pages: offer a goodnight bookmark (once a night)
  useEffect(() => {
    if (
      status !== "ready" ||
      showTip ||
      goodnight ||
      pageTurns.current < 2 ||
      !isNight()
    )
      return;
    if (localStorage.getItem(nightKey())) return;
    localStorage.setItem(nightKey(), "1");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- shown in response to reading, once a night
    setGoodnight(true);
  }, [pageCfi, status, showTip, goodnight]);

  async function sayGoodnight() {
    haptic("success");
    setGoodnight(false);
    if (!pageBookmarks.length) await toggleBookmark();
    nudge(id, "night");
    await saveNow();
    toast("Sweet dreams");
  }

  async function toggleBookmark() {
    haptic("tap");
    const l = locRef.current;
    if (!l || !me) return;
    if (pageBookmarks.length) {
      const ids = pageBookmarks.map((b) => b.id);
      setBookmarks((all) => all.filter((b) => !ids.includes(b.id)));
      await supabase.from("bookmarks").delete().in("id", ids);
      return;
    }
    const excerpt =
      (viewRef.current?.lastLocation?.range?.toString() ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 140) || null;
    const { data } = await supabase
      .from("bookmarks")
      .insert({
        book_id: id,
        reader_id: me.id,
        cfi: collapseCached(l.cfi),
        fraction: l.fraction,
        chapter: l.chapter,
        excerpt,
      })
      .select()
      .single();
    if (data)
      setBookmarks((all) =>
        [...all, data as Bookmark].sort((a, b) => a.fraction - b.fraction),
      );
    else if (isOffline()) toast("You’re offline. Try again when connected.");
  }

  /** Remember where you are before jumping somewhere, so you can come back. */
  const rememberSpot = () => {
    const l = locRef.current;
    if (!l) return;
    setReturnTo({ cfi: l.cfi, label: l.chapter ?? pct(l.fraction) });
    returnTurns.current = 0;
  };

  const jumpTo = (cfi: string) => {
    rememberSpot();
    setFollowing(false);
    viewRef.current?.goTo(cfi);
    setPanel(null);
    setChrome(false);
  };

  const openList = openCfi ? (byCfi.get(openCfi) ?? []) : [];
  const ritualProgress = computeRitualProgress(ritualGoal, todayRitual, dayPeriodWord());
  const chapterTimeLabel = formatMinutesLeft(loc?.sectionMin);
  const bookTimeLabel = formatMinutesLeft(loc?.totalMin);

  if (!me) return <div className="fixed inset-0 bg-cream" />;

  return (
    <div className="fixed inset-0 overflow-hidden" style={{ background: theme.bg, color: theme.fg }}>
      {/* Subtle warm paper grain overlay when enabled on light themes */}
      {prefs.paperGrain && prefs.theme !== "night" && (
        <div aria-hidden className="reader-paper-grain pointer-events-none absolute inset-0 z-[1]" />
      )}

      {/* The book */}
      <div
        ref={hostRef}
        className="absolute inset-x-0"
        // Book pages are see-through and use a light color scheme; keep their frame on the same
        // scheme, or browsers paint a solid white backing behind them in dark mode.
        style={{ top: "env(safe-area-inset-top)", bottom: "env(safe-area-inset-bottom)", colorScheme: "light" }}
      />

      {/* Page doodles & pinned sticky notes anchored to the current EPUB page */}
      {status === "ready" && currentPageKey && (
        <div
          className="pointer-events-none absolute inset-x-0 z-10"
          style={{ top: "env(safe-area-inset-top)", bottom: "env(safe-area-inset-bottom)" }}
        >
          <DoodleOverlay
            strokes={pageMyStrokes}
            partnerStrokes={pagePartnerStrokes}
            active={studioActive && studioTool !== "sticky"}
            tool={studioTool === "sticky" ? "pen" : studioTool}
            color={inkColor}
            size={inkSize}
            dark={prefs.theme === "night"}
            onChange={(next) => commitBookStrokes(currentPageKey, loc?.fraction ?? 0, next)}
          />
          <StickyNoteLayer
            stickies={pageStickies}
            meId={me.id}
            colorOf={colorOf}
            placing={studioActive && studioTool === "sticky"}
            dark={prefs.theme === "night"}
            onPlaceAt={(x, y) => {
              setEditingSticky(null);
              setDraftStickyPos({ cfi: currentPageKey, x, y, fraction: loc?.fraction ?? 0 });
            }}
            onOpen={(s) => {
              setDraftStickyPos(null);
              setEditingSticky(s);
            }}
            onMove={(stickyId, x, y) => {
              setStickies((all) => all.map((s) => (s.id === stickyId ? { ...s, x, y } : s)));
              void updateStickyNote(stickyId, { x, y });
            }}
          />
        </div>
      )}

      {/* Line focus reading ruler */}
      {status === "ready" && !studioActive && (
        <LineFocusOverlay
          size={prefs.lineFocus ?? "off"}
          fontSizePct={prefs.size}
          spacing={prefs.spacing ?? "normal"}
          dark={prefs.theme === "night"}
          onClose={() => setPrefs({ lineFocus: "off" })}
        />
      )}

      {status === "loading" && (
        // covers the book while it opens, so the first page doesn't show through
        <div className="absolute inset-0 z-10 grid place-items-center" style={{ background: theme.bg }}>
          <div className="text-center">
            <LemonMark className="mx-auto size-16 animate-pulse" />
            <p className="mt-3 text-sm" style={{ color: theme.muted }}>Opening {book?.title ?? "your book"}…</p>
          </div>
        </div>
      )}
      {status === "error" && (
        <div className="absolute inset-0 grid place-items-center px-8 text-center">
          <div>
            <LemonMark className="mx-auto size-12" />
            <p className="mt-2 font-medium">{errorMsg}</p>
            <Link href="/reading" className="mt-4 inline-block underline">Back to the shelf</Link>
          </div>
        </div>
      )}

      {/* Quiet footer: chapter + interactive progress (tap to cycle % / time left / session pages) */}
      {status === "ready" && !chrome && (
        <div
          className="pointer-events-none absolute inset-x-0 flex items-center justify-between gap-4 px-6 text-[11px]"
          style={{ bottom: "env(safe-area-inset-bottom)", height: 40, color: theme.muted }}
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            {ambience.mode !== "off" && (
              <button
                type="button"
                onClick={() => {
                  haptic("tick");
                  setPanel("type");
                }}
                className="pointer-events-auto inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium opacity-80 transition-transform duration-150 active:scale-95"
                style={{ background: "rgba(127,127,127,0.14)" }}
                aria-label="Reading ambience active"
              >
                <HeadphonesIcon className="size-2.5" />
              </button>
            )}
            <span className="truncate">{loc?.chapter ?? ""}</span>
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              haptic("tick");
              setFooterMode((m) => (m === "pct" ? "time" : m === "time" ? "session" : "pct"));
            }}
            className="pointer-events-auto flex shrink-0 items-center gap-2 rounded-full py-1 pl-2 tabular-nums transition-transform duration-150 active:scale-95"
            aria-label="Cycle reading progress display"
          >
            {footerMode === "time" ? (
              <span>{chapterTimeLabel ? `${chapterTimeLabel} in ch.` : bookTimeLabel ?? pct(loc?.fraction)}</span>
            ) : footerMode === "session" ? (
              <span className="flex items-center gap-1.5">
                <RitualRing fraction={ritualProgress.fraction} done={ritualProgress.done} size={13} strokeWidth={2.2} />
                <span>{ritualProgress.shortLabel}</span>
              </span>
            ) : (
              <>
                {partner && partnerPos && (
                  <span className="flex items-center gap-1">
                    <span className="inline-block size-2 rounded-full" style={{ background: partner.color }} />
                    {pct(partnerPos.fraction)}
                  </span>
                )}
                <span className="flex items-center gap-1">
                  <span className="inline-block size-2 rounded-full" style={{ background: me.color }} />
                  {pct(loc?.fraction)}
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Bookmark ribbon on the page corner (unfurls smoothly, tap to toggle) */}
      {status === "ready" && pageBookmarks.length > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setTocTab("bookmarks");
            setPanel("toc");
          }}
          aria-label="Open bookmarks"
          className={`ribbon-unfurl absolute right-6 z-10 transition-opacity duration-200 motion-reduce:transition-none ${chrome ? "pointer-events-none opacity-0" : ""}`}
          style={{ top: "env(safe-area-inset-top)" }}
        >
          <svg viewBox="0 0 16 28" width="16" height="28" aria-hidden>
            <path d="M0 0 H16 V28 L8 21 L0 28 Z" fill={me.color} />
          </svg>
        </button>
      )}

      {/* Live pill: partner is in this book right now (+ one-tap emoji spark!) */}
      {status === "ready" && partner && partnerHere && (
        <div
          className={`absolute left-1/2 z-20 flex h-9 max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-1 rounded-full p-1 text-xs font-medium transition-[translate,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${g} ${
            chrome ? "pointer-events-none -translate-y-3 opacity-0" : ""
          }`}
          style={{ top: "calc(env(safe-area-inset-top) + 10px)", color: theme.fg }}
        >
          <button
            type="button"
            onClick={() => setPanel("live")}
            className="flex min-w-0 items-center gap-2 rounded-full pr-2 pl-0.5 transition-transform duration-150 active:scale-95"
          >
            <span className="live-pulse shrink-0 rounded-full">
              <Avatar reader={partner} size={26} mood="reading" />
            </span>
            <span className="truncate">
              {following
                ? `Following ${partner.name}`
                : partnerFollowingMe
                  ? `${partner.name} is following you`
                  : `${partner.name} is here`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => tossReaction("💛")}
            aria-label={`Send a heart spark to ${partner.name}`}
            className="grid size-7 shrink-0 place-items-center rounded-full text-sm transition-transform duration-150 active:scale-90"
            style={{ background: "rgba(245, 203, 46, 0.25)" }}
          >
            💛
          </button>
        </div>
      )}

      {/* Brief chapter transition / milestone banner (hidden while chrome or live pill occupies top) */}
      {status === "ready" && !chrome && !partnerHere && (
        <ChapterBanner banner={chapterBanner} glassClass={g} fg={theme.fg} muted={theme.muted} />
      )}

      {/* Rising emoji sparks along the page margin */}
      <ReactionBurstLayer sparks={sparks} />

      {/* Floating controls: slide in when you tap the middle of the page */}
      {status === "ready" && (
        <>
          <header
            inert={!chrome}
            className={`pointer-events-none absolute inset-x-0 top-0 z-20 px-safe pt-[calc(env(safe-area-inset-top)+8px)] transition-[translate,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              chrome ? "" : "-translate-y-[120%] opacity-0"
            }`}
          >
            <div
              className={`pointer-events-auto mx-auto flex h-12 max-w-2xl items-center gap-1 rounded-full pr-1.5 pl-1 ${g}`}
              style={{ color: theme.fg }}
            >
              <Link
                href="/reading"
                className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-black/5"
                aria-label="Back to shelf"
              >
                <ChevronLeftIcon className="size-5" />
              </Link>
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate font-serif text-[15px] font-semibold">{book?.title}</p>
                <p className="truncate text-[11px]" style={{ color: theme.muted }}>
                  {loc?.chapter}
                </p>
              </div>
              <button
                onClick={() => {
                  haptic("tap");
                  if (listenOpen) {
                    clearTtsHighlight();
                    setListenOpen(false);
                    return;
                  }
                  if (!startListenFrom(null, true)) {
                    toast("Nothing to read on this page");
                    return;
                  }
                  setChrome(false);
                  setStudioActive(false);
                }}
                className={`grid size-10 shrink-0 place-items-center rounded-full transition-[background-color,transform] duration-150 active:scale-90 ${
                  listenOpen ? "bg-lemon text-on-lemon" : ""
                }`}
                aria-label={listenOpen ? "Close listen player" : "Listen from current page"}
                title="Listen from current page (Kokoro AI voice)"
                aria-pressed={listenOpen}
              >
                <HeadphonesIcon className="size-4.5" />
              </button>
              <button
                onClick={() => {
                  haptic("tap");
                  setTocTab("search");
                  setPanel("toc");
                }}
                className="grid size-10 shrink-0 place-items-center rounded-full transition-transform duration-150 active:scale-90"
                aria-label="Search in book"
                title="Search in book"
              >
                <SearchIcon className="size-4.5" />
              </button>
              <button
                onClick={toggleBookmark}
                className="grid size-10 shrink-0 place-items-center rounded-full"
                aria-label={
                  pageBookmarks.length
                    ? "Remove bookmark"
                    : "Bookmark this page"
                }
                aria-pressed={pageBookmarks.length > 0}
              >
                <BookmarkIcon
                  className="size-5"
                  fill={pageBookmarks.length ? me.color : "none"}
                  stroke={pageBookmarks.length ? me.color : "currentColor"}
                />
              </button>
              {offline ? (
                <span
                  className="flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium"
                  style={{ background: "rgba(127,127,127,.14)" }}
                >
                  <CloudOffIcon className="size-3.5" /> Offline
                </span>
              ) : partner && partnerHere ? (
                <button
                  onClick={() => setPanel("live")}
                  className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-lemon px-3.5 text-xs font-semibold text-on-lemon"
                >
                  <span className="size-2 rounded-full bg-leaf" /> Live
                </button>
              ) : partner ? (
                <button
                  onClick={async () => {
                    haptic("tap");
                    toast(await nudge(id, "read"));
                  }}
                  className="h-9 shrink-0 rounded-full bg-lemon px-3.5 text-xs font-semibold text-on-lemon"
                >
                  Read with me?
                </button>
              ) : null}
            </div>
          </header>

          <div
            inert={!chrome}
            className={`pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-safe pb-[calc(env(safe-area-inset-bottom)+12px)] transition-[translate,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              chrome ? "" : "translate-y-[120%] opacity-0"
            }`}
          >
            <div
              className={`pointer-events-auto w-full max-w-lg rounded-[28px] px-4 pt-3 pb-1.5 ${g}`}
              style={{ color: theme.fg }}
            >
              {/* Calm personal daily reading rhythm ring & chapter time estimate */}
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]" style={{ color: theme.muted }}>
                <button
                  type="button"
                  onClick={() => {
                    haptic("tick");
                    setPanel("type");
                  }}
                  aria-label="Adjust daily reading rhythm"
                  className="flex min-w-0 items-center gap-2 rounded-full py-0.5 pr-2 transition-transform duration-150 active:scale-95"
                >
                  <RitualRing fraction={ritualProgress.fraction} done={ritualProgress.done} size={18} strokeWidth={2.5} />
                  <span className="truncate font-medium tabular-nums" style={{ color: theme.fg }}>
                    {ritualProgress.label}
                  </span>
                </button>
                <span className="shrink-0 tabular-nums">
                  {chapterTimeLabel ?? bookTimeLabel ?? ""}
                </span>
              </div>
              <ProgressTrack
                me={{ color: me.color, fraction: loc?.fraction ?? 0 }}
                partner={
                  partner && partnerPos
                    ? { color: partner.color, fraction: partnerPos.fraction, name: partner.name }
                    : null
                }
                markers={trackMarkers}
                onSeek={(f) => {
                  rememberSpot();
                  setFollowing(false);
                  viewRef.current?.goToFraction(f);
                }}
                onPartner={() => partnerPos && jumpTo(partnerPos.cfi)}
                muted={theme.muted}
              />
              <div className={`mt-2 grid text-[10.5px] ${partner ? "grid-cols-5" : "grid-cols-4"}`}>
                <ChromeButton icon={ListIcon} label="Contents" onClick={() => setPanel("toc")} />
                <ChromeButton
                  icon={MessageSquareQuoteIcon}
                  label={totalNotesBadge ? `Notes · ${totalNotesBadge}` : "Notes"}
                  onClick={() => setPanel("notes")}
                />
                <ChromeButton
                  icon={PenToolIcon}
                  label="Markup"
                  onClick={() => {
                    haptic("tap");
                    setChrome(false);
                    setStudioActive(true);
                  }}
                />
                {partner && (
                  <ChromeButton
                    icon={LocateFixedIcon}
                    label={`To ${partner.name}`}
                    disabled={!partnerPos}
                    onClick={() => partnerPos && jumpTo(partnerPos.cfi)}
                  />
                )}
                <ChromeButton icon={ALargeSmallIcon} label="Text" onClick={() => setPanel("type")} />
              </div>
            </div>
          </div>
        </>
      )}

      {peek && <PeekBot peek={peek} />}

      {/* "Previously in this book…" warm re-entry card after being away */}
      <PreviouslyCard
        open={status === "ready" && showRecap && !chrome && !selection && !goodnight && !studioActive && !showTip}
        chapter={loc?.chapter ?? null}
        chapterTimeLabel={chapterTimeLabel}
        greeting={formatAbsenceGreeting(recapGapMs, ritualGoal)}
        anchor={memoryAnchor}
        waitingCount={partner ? waitingPartner.count : 0}
        partnerName={partner?.name}
        meColor={me.color}
        glassClass={g}
        fg={theme.fg}
        muted={theme.muted}
        onDismiss={() => {
          haptic("tick");
          setShowRecap(false);
        }}
      />

      {/* Late at night: goodnight bookmark */}
      {status === "ready" && goodnight && !chrome && !selection && (
        <div
          className={`sheet-in absolute inset-x-3 z-30 mx-auto flex max-w-md items-center gap-3 rounded-[28px] p-3 ${g}`}
          style={{ bottom: "calc(env(safe-area-inset-bottom) + 12px)", color: theme.fg }}
          role="dialog"
          aria-label="Goodnight bookmark"
        >
          <BotHead color={me.color} size={52} mood="sleepy" />
          <p className="min-w-0 flex-1 font-medium">Goodnight bookmark?</p>
          <button onClick={() => setGoodnight(false)} className="rounded-full px-3 py-2.5 text-sm opacity-70">
            Not yet
          </button>
          <button onClick={sayGoodnight} className="rounded-full bg-lemon px-4 py-2.5 text-sm font-semibold text-on-lemon">
            Goodnight
          </button>
        </div>
      )}

      {/* Back to where you were */}
      {status === "ready" && returnTo && !chrome && !selection && (
        <button
          onClick={() => {
            haptic("tick");
            const target = returnTo.cfi;
            setReturnTo(null);
            returnTurns.current = null;
            setFollowing(false);
            viewRef.current?.goTo(target);
          }}
          className={`fade-in absolute left-1/2 z-20 flex h-9 max-w-[80vw] -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium ${g}`}
          style={{ bottom: "calc(env(safe-area-inset-bottom) + 44px)", color: theme.fg }}
        >
          <Undo2Icon className="size-4 shrink-0" />
          <span className="truncate">{returnTo.label}</span>
        </button>
      )}

      {/* First time in the reader: where to tap */}
      {showTip && (
        <button
          className="fade-in absolute inset-0 z-40 grid grid-cols-[28%_1fr_28%] text-sm font-medium"
          style={{
            background:
              prefs.theme === "night"
                ? "rgb(28 26 22 / .88)"
                : "rgb(255 253 245 / .9)",
            color: theme.fg,
          }}
          onClick={() => {
            localStorage.setItem("lemon-tip-reader", "1");
            setShowTip(false);
          }}
          aria-label="Got it"
        >
          <span className="flex flex-col items-center justify-center gap-1 border-r border-dashed border-current/20">
            <span className="text-2xl">‹</span>Back
          </span>
          <span className="flex flex-col items-center justify-center gap-2">
            <BotHead color={me.color} size={56} mood="happy" bob />
            Menu
            <span className="mt-6 text-xs opacity-50">Tap to start</span>
          </span>
          <span className="flex flex-col items-center justify-center gap-1 border-l border-dashed border-current/20">
            <span className="text-2xl">›</span>Next
          </span>
        </button>
      )}

      {/* Markup studio dock: Pen, Doodle Highlighter, Sticky Note, Eraser */}
      {status === "ready" && studioActive && (
        <InkToolbar
          tool={studioTool}
          onToolChange={setStudioTool}
          color={inkColor}
          onColorChange={setInkColor}
          stickyColor={stickyColor}
          onStickyColorChange={setStickyColor}
          size={inkSize}
          onSizeChange={setInkSize}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          hasStrokes={pageMyStrokes.length > 0}
          onUndo={handleBookUndo}
          onRedo={handleBookRedo}
          onClear={() => {
            if (!currentPageKey) return;
            commitBookStrokes(currentPageKey, loc?.fraction ?? 0, [], true);
            toast("Page doodles cleared");
          }}
          onDone={() => setStudioActive(false)}
          dark={prefs.theme === "night"}
          hint={
            studioTool === "sticky"
              ? "Tap anywhere on the page to place a sticky note"
              : studioTool === "highlighter"
                ? "Draw freely to doodle-highlight"
                : undefined
          }
        />
      )}

      {/* Tap-to-define mode indicator */}
      {dictMode && !dictTarget && (
        <div
          className={`sheet-in absolute left-1/2 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-full px-4 py-2 text-xs font-semibold ${g}`}
          style={{ bottom: "calc(env(safe-area-inset-bottom) + 14px)", color: theme.fg }}
        >
          <BookAIcon className="size-3.5 text-lemon-deep" />
          <span>Tap any word to define</span>
          <button
            type="button"
            onClick={() => {
              haptic("tick");
              setDictMode(false);
            }}
            className="rounded-full bg-lemon px-2.5 py-0.5 text-[11px] font-semibold text-on-lemon active:scale-95"
          >
            Done
          </button>
        </div>
      )}

      {/* Selection actions */}
      {selection && !composer && !studioActive && (
        <HighlightActionBar
          className={`sheet-in absolute ${g}`}
          inlineStyle={{ bottom: "calc(env(safe-area-inset-bottom) + 12px)", color: theme.fg }}
          color={hlColor}
          style={hlStyle}
          onColorChange={setHlColor}
          onStyleChange={setHlStyle}
          onHighlight={() => createAnnotation({ color: hlColor, style: hlStyle })}
          onEmoji={(emoji) => createAnnotation({ emoji, color: hlColor, style: hlStyle })}
          onNote={() => setComposer(true)}
          onListen={() => {
            haptic("tap");
            const range = selection.range;
            viewRef.current?.deselect();
            setSelection(null);
            if (!startListenFrom(range, true)) {
              toast("Nothing to read from here");
              return;
            }
            setChrome(false);
            setStudioActive(false);
          }}
          onDefine={
            isLookupCandidate(selection.text)
              ? () => {
                  const view = viewRef.current;
                  const s = selection;
                  const word = extractLookupWord(s.text);
                  if (!word) return;
                  const context = extractContextFromRange(s.range);
                  const cfi = view?.getCFI(s.index, s.range) ?? locRef.current?.cfi ?? null;
                  view?.deselect();
                  setSelection(null);
                  setDictTarget({ word, context: context || null, bookId: id, cfi });
                }
              : undefined
          }
          onSticky={() => {
            const view = viewRef.current;
            const s = selection;
            if (!view || !s) return;
            const cfi = view.getCFI(s.index, s.range);
            const fraction = rangeFraction(view, s.index, s.range);
            view.deselect();
            setSelection(null);
            setEditingSticky(null);
            setDraftStickyPos({
              cfi,
              x: 0.78,
              y: 0.28,
              fraction,
              initialBody: `“${s.text.slice(0, 140)}”\n`,
            });
          }}
          onCopy={() => {
            navigator.clipboard?.writeText(selection.text);
            viewRef.current?.deselect();
            setSelection(null);
            toast("Copied");
          }}
        />
      )}

      <DictionarySheet
        target={dictTarget}
        readerId={me.id}
        tone={prefs.theme === "night" ? "dark" : "light"}
        onClose={() => setDictTarget(null)}
        onToast={toast}
      />

      <ListenPlayer
        open={listenOpen && !chrome && !selection && !studioActive}
        title={book?.title ?? "Lemon"}
        subtitle={loc?.chapter}
        text=""
        sentencesOverride={listenSentences}
        sessionKey={listenSession}
        glassClass={g}
        fg={theme.fg}
        muted={theme.muted}
        onSentenceChange={(idx) => {
          const view = viewRef.current;
          const span = listenSpansRef.current[idx];
          if (!view || !span?.cfi) return;
          clearTtsHighlight();
          ttsCfiRef.current = span.cfi;
          const needsTurn = !onPage(span.cfi, locRef.current?.cfi);
          if (needsTurn) {
            ttsNavigatingRef.current = true;
            void Promise.resolve(view.goTo(span.cfi)).finally(() => {
              setTimeout(() => {
                ttsNavigatingRef.current = false;
                if (ttsCfiRef.current === span.cfi) {
                  view.addAnnotation({ value: span.cfi }).catch?.(() => {});
                }
              }, 220);
            });
          } else {
            view.addAnnotation({ value: span.cfi }).catch?.(() => {});
          }
        }}
        onPlaybackChange={(isPlaying) => {
          if (!isPlaying) {
            clearTtsHighlight();
            scheduleSave();
          }
        }}
        onFinished={() => {
          clearTtsHighlight();
          void (async () => {
            ttsNavigatingRef.current = true;
            await viewRef.current?.next?.();
            setTimeout(() => {
              ttsNavigatingRef.current = false;
              if (listenOpenRef.current) {
                startListenFromRef.current(null, true);
              }
            }, 420);
          })();
        }}
        onClose={() => {
          clearTtsHighlight();
          scheduleSave();
          setListenOpen(false);
        }}
      />

      <NoteComposer
        open={composer && !!selection}
        quote={selection?.text ?? ""}
        initialColor={hlColor}
        initialStyle={hlStyle}
        tone={prefs.theme === "night" ? "dark" : "light"}
        onCancel={() => setComposer(false)}
        onSave={(draft) => {
          setHlColor(draft.color);
          setHlStyle(draft.style);
          createAnnotation(draft);
        }}
      />

      {/* Sticky note create / edit / view sheet */}
      <StickyNoteEditor
        open={!!editingSticky || !!draftStickyPos}
        sticky={editingSticky}
        defaultColor={stickyColor}
        initialBody={draftStickyPos?.initialBody ?? ""}
        readOnly={!!editingSticky && editingSticky.reader_id !== me.id}
        authorName={editingSticky ? nameOf(editingSticky.reader_id) : undefined}
        authorColor={editingSticky ? colorOf(editingSticky.reader_id) : undefined}
        tone={prefs.theme === "night" ? "dark" : "light"}
        onClose={() => {
          setEditingSticky(null);
          setDraftStickyPos(null);
        }}
        onSave={async (data) => {
          setStickyColor(data.color);
          if (editingSticky) {
            const updated = await updateStickyNote(editingSticky.id, data);
            if (updated) setStickies((all) => all.map((s) => (s.id === updated.id ? updated : s)));
            setEditingSticky(null);
            toast("Sticky updated");
          } else if (draftStickyPos) {
            const created = await createStickyNote({
              reader_id: me.id,
              book_id: id,
              cfi: draftStickyPos.cfi,
              x: draftStickyPos.x,
              y: draftStickyPos.y,
              fraction: draftStickyPos.fraction,
              ...data,
            });
            setStickies((all) => [created, ...all.filter((s) => s.id !== created.id)]);
            const pinnedFraction = draftStickyPos.fraction;
            setDraftStickyPos(null);
            const partnerFrac = partnerPosRef.current?.fraction;
            if (partner && partnerFrac !== undefined && pinnedFraction > partnerFrac + SPOILER_SLACK) {
              toast(`Sticky locked until ${partner.name} reaches ${pct(pinnedFraction)}`);
            } else {
              toast("Sticky note pinned");
            }
          }
        }}
        onDelete={
          editingSticky
            ? async () => {
                const targetId = editingSticky.id;
                setEditingSticky(null);
                setStickies((all) => all.filter((s) => s.id !== targetId));
                await deleteStickyNote(targetId);
                toast("Sticky removed");
              }
            : undefined
        }
      />

      {/* A highlight was tapped */}
      <Sheet open={!!openCfi && openList.length > 0} onClose={() => setOpenCfi(null)} tone={prefs.theme === "night" ? "dark" : "light"}>
        {openList.length > 0 && (
          <AnnotationThread
            list={openList}
            replies={repliesByAnnId.get(openList[0].id) ?? []}
            meId={me.id}
            colorOf={colorOf}
            nameOf={nameOf}
            dark={prefs.theme === "night"}
            onDeleted={(annId) => {
              setAnns((all) => all.filter((x) => x.id !== annId));
              if (openList.length <= 1) setOpenCfi(null);
            }}
            onReply={(r) =>
              setReplies((all) => [...all.filter((x) => x.id !== r.id), r])
            }
            onUpdated={(a) =>
              setAnns((all) => all.map((x) => (x.id === a.id ? a : x)))
            }
            onError={toast}
            onCard={(a) => {
              setOpenCfi(null);
              setCardFor(a);
            }}
          />
        )}
      </Sheet>

      <QuoteCard annotation={cardFor} book={book} me={me} partner={partner} onClose={() => setCardFor(null)} />

      <BookFinishedCard
        open={finishedCelebration}
        book={book}
        me={me}
        partner={partner}
        stats={{ sessionPages, highlights: visible.length, stickies: visibleStickies.length }}
        dark={prefs.theme === "night"}
        onClose={() => setFinishedCelebration(false)}
      />

      <Sheet
        open={panel === "notes"}
        onClose={() => setPanel(null)}
        tone={prefs.theme === "night" ? "dark" : "light"}
        title={
          <div className="flex items-center justify-between gap-2">
            <span>Notes</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPanel(null);
                  if (!currentPageKey) return;
                  setEditingSticky(null);
                  setDraftStickyPos({ cfi: currentPageKey, x: 0.78, y: 0.25, fraction: loc?.fraction ?? 0 });
                }}
                className="flex items-center gap-1 rounded-full bg-lemon px-2.5 py-1 font-sans text-xs font-semibold text-on-lemon active:scale-95"
              >
                <StickyNoteIcon className="size-3.5" /> Sticky
              </button>
              {totalNotesBadge > 0 && (
                <button
                  type="button"
                  onClick={exportMarkdown}
                  className="flex items-center gap-1 rounded-full px-2.5 py-1 font-sans text-xs font-medium active:scale-95"
                  style={{ background: "rgba(127,127,127,0.14)" }}
                >
                  <CopyIcon className="size-3" /> Markdown
                </button>
              )}
            </div>
          </div>
        }
      >
        <div className="mb-3 space-y-2">
          {totalNotesBadge > 0 && (
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 opacity-45" />
              <input
                value={notesQuery}
                onChange={(e) => setNotesQuery(e.target.value)}
                placeholder="Search notes, quotes, tags…"
                className="w-full rounded-full border border-current/15 bg-transparent py-2 pr-3 pl-9 text-sm outline-none focus:border-lemon-deep"
              />
            </div>
          )}
          <div className="flex gap-1.5 text-xs font-medium">
            {(
              [
                ["all", `All · ${totalNotesBadge}`],
                ["highlights", `Highlights · ${visible.length}`],
                ["stickies", `Stickies · ${visibleStickies.length}`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setNotesFilter(key)}
                className={`rounded-full px-3 py-1.5 transition-colors ${
                  notesFilter === key ? "bg-lemon font-semibold text-on-lemon" : "opacity-70"
                }`}
                style={{ background: notesFilter === key ? undefined : "rgba(127,127,127,0.12)" }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {totalNotesBadge === 0 && (
          <p className="py-4 text-center text-sm opacity-70">
            Select text to highlight, or tap Markup to doodle & drop sticky notes.
          </p>
        )}

        <div className="space-y-3">
          {notesFilter !== "highlights" &&
            filteredStickies.map((s) => (
              <StickyNoteCard
                key={s.id}
                sticky={s}
                isMine={s.reader_id === me.id}
                authorName={nameOf(s.reader_id)}
                authorColor={colorOf(s.reader_id)}
                sourceLabel={pct(s.fraction)}
                dark={prefs.theme === "night"}
                onOpen={() => {
                  if (s.cfi) jumpTo(s.cfi);
                  else setPanel(null);
                  setTimeout(() => setEditingSticky(s), 350);
                }}
                onToggleCheck={async (nextBody) => {
                  const updated = await updateStickyNote(s.id, { body: nextBody });
                  if (updated) setStickies((all) => all.map((x) => (x.id === updated.id ? updated : x)));
                }}
                onTogglePin={async () => {
                  const updated = await updateStickyNote(s.id, { pinned: !s.pinned });
                  if (updated) setStickies((all) => all.map((x) => (x.id === updated.id ? updated : x)));
                }}
              />
            ))}

          {notesFilter !== "stickies" &&
            filteredAnns.map((a) => {
              const swatch = resolveHighlightColor(a.color, colorOf(a.reader_id));
              return (
                <div key={a.id} className="relative">
                  <button
                    onClick={() => {
                      jumpTo(a.cfi);
                      setTimeout(() => setOpenCfi(a.cfi), 450);
                    }}
                    className={`block w-full rounded-2xl p-3 text-left ${a.reader_id === me.id ? "pr-12" : ""}`}
                    style={{ background: "rgba(127,127,127,.08)" }}
                  >
                    <div className="flex items-center gap-2 text-xs opacity-70">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: swatch }} />
                      <BotHead color={colorOf(a.reader_id)} size={18} />
                      <span className="min-w-0 truncate tabular-nums">{nameOf(a.reader_id)} · {a.chapter ?? pct(a.fraction)}</span>
                      {a.emoji && (
                        <span className="ml-auto shrink-0 text-base">{a.emoji}</span>
                      )}
                    </div>
                    <p
                      className="mt-1.5 line-clamp-3 border-l-2 pl-2.5 font-serif text-[15px] italic leading-snug break-words [overflow-wrap:anywhere]"
                      style={{ borderColor: swatch }}
                    >
                      “{a.quote}”
                    </p>
                    {a.note && <p className="mt-1.5 line-clamp-3 text-sm break-words [overflow-wrap:anywhere]">{a.note}</p>}
                    {a.doodle && a.doodle.length > 0 && (
                      <div className="mt-2 h-20 overflow-hidden rounded-xl border border-current/10 bg-white/40 dark:bg-black/20">
                        <DoodleSvg strokes={a.doodle} aspect={0.35} dark={prefs.theme === "night"} />
                      </div>
                    )}
                    {a.tags && a.tags.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {a.tags.map((t) => (
                          <span key={t} className="rounded-full bg-lemon/30 px-2 py-0.5 text-[10.5px] font-medium">
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}
                    {(replyCountByAnnId.get(a.id) ?? 0) > 0 && (
                      <p className="mt-1 flex items-center gap-1 text-xs tabular-nums opacity-60">
                        <MessageCircleIcon className="size-3.5" /> {replyCountByAnnId.get(a.id)}
                      </p>
                    )}
                  </button>
                  {a.reader_id === me.id && (
                    <ConfirmButton
                      ariaLabel="Delete highlight"
                      confirmLabel="Delete?"
                      className="absolute top-2 right-2 grid h-8 min-w-8 place-items-center rounded-full px-2 text-xs font-semibold opacity-70"
                      onConfirm={async () => {
                        const { error } = await supabase
                          .from("annotations")
                          .delete()
                          .eq("id", a.id);
                        if (error)
                          return toast(isOffline() ? "You’re offline" : "Couldn’t delete");
                        setAnns((all) => all.filter((x) => x.id !== a.id));
                        toast("Deleted");
                      }}
                    >
                      <Trash2Icon className="size-4" />
                    </ConfirmButton>
                  )}
                </div>
              );
            })}
        </div>
        {lockedCount > 0 && partner && (
          <p className="mt-4 flex items-center justify-center gap-1.5 rounded-2xl bg-lemon/20 p-3 text-center text-sm">
            <LockIcon className="size-3.5 shrink-0" /> {lockedCount} more from {partner.name} ahead
          </p>
        )}
      </Sheet>

      <Sheet open={panel === "toc"} onClose={() => setPanel(null)} tone={prefs.theme === "night" ? "dark" : "light"}>
        <div className="mb-4 grid grid-cols-3 rounded-full p-1 text-xs font-medium sm:text-sm" style={{ background: "rgba(127,127,127,.12)" }}>
          {(
            [
              ["chapters", "Chapters"],
              [
                "bookmarks",
                bookmarks.length
                  ? `Saved · ${bookmarks.length}`
                  : "Bookmarks",
              ],
              ["search", "Search"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTocTab(key)}
              className={`rounded-full py-2 transition-[color,background-color] duration-150 ${tocTab === key ? "bg-paper text-ink ring-1 ring-ink/5" : "opacity-60 hover:opacity-85"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {tocTab === "chapters" ? (
          <TocList
            items={toc}
            current={loc?.chapter ?? null}
            onGo={(href) => {
              rememberSpot();
              setFollowing(false);
              viewRef.current?.goTo(href);
              setPanel(null);
              setChrome(false);
            }}
          />
        ) : tocTab === "search" ? (
          <div className="space-y-3">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void runBookSearch(bookQuery);
              }}
            >
              <div className="relative min-w-0 flex-1">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 opacity-45" />
                <input
                  value={bookQuery}
                  onChange={(e) => setBookQuery(e.target.value)}
                  placeholder="Find a word or quote in this book…"
                  className="w-full rounded-full border border-current/15 bg-transparent py-2 pr-3 pl-9 text-sm outline-none focus:border-lemon-deep"
                />
              </div>
              <button
                type="submit"
                disabled={bookQuery.trim().length < 2 || bookSearching}
                className="shrink-0 rounded-full bg-lemon px-4 text-xs font-semibold text-on-lemon transition-transform duration-150 active:scale-95 disabled:opacity-50"
              >
                {bookSearching ? `${Math.round(bookSearchPct * 100)}%` : "Find"}
              </button>
            </form>
            {bookSearchHits.length === 0 && !bookSearching && (
              <p className="py-6 text-center text-sm opacity-60">
                {bookQuery.trim().length >= 2 && bookSearchPct >= 1
                  ? "No matches found in this book"
                  : "Search any character, line, or phrase"}
              </p>
            )}
            <div className="space-y-3">
              {bookSearchHits.map((gItem, gi) => (
                <div key={`${gItem.label}-${gi}`} className="space-y-1.5">
                  <p className="px-1 text-xs font-semibold opacity-60">{gItem.label}</p>
                  {gItem.subitems.map((hit, hi) => (
                    <button
                      key={`${hit.cfi}-${hi}`}
                      type="button"
                      onClick={() => jumpTo(hit.cfi)}
                      className="block w-full rounded-2xl p-3 text-left font-serif text-[14.5px] leading-snug transition-transform duration-150 active:scale-[0.98]"
                      style={{ background: "rgba(127,127,127,.08)" }}
                    >
                      <span className="opacity-70">{hit.excerpt.pre}</span>
                      <mark className="rounded bg-lemon/60 px-0.5 text-ink">{hit.excerpt.match}</mark>
                      <span className="opacity-70">{hit.excerpt.post}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ) : bookmarks.length === 0 ? (
          <p className="py-6 text-center text-sm opacity-60">Tap the bookmark at the top to save a page</p>
        ) : (
          <ul className="space-y-2">
            {bookmarks.map((b) => (
              <li key={b.id} className="flex items-start gap-1 rounded-2xl p-3" style={{ background: "rgba(127,127,127,.08)" }}>
                <button className="min-w-0 flex-1 text-left" onClick={() => jumpTo(b.cfi)}>
                  <p className="flex items-center gap-1.5 text-xs opacity-60">
                    <BookmarkIcon className="size-3.5 shrink-0" fill={me.color} stroke={me.color} />
                    <span className="min-w-0 truncate tabular-nums">{b.chapter ?? pct(b.fraction)} · {pct(b.fraction)}</span>
                  </p>
                  {b.excerpt && (
                    <p className="mt-1 line-clamp-2 font-serif text-[15px] leading-snug break-words [overflow-wrap:anywhere]">
                      {b.excerpt}
                    </p>
                  )}
                </button>
                <button
                  aria-label="Remove bookmark"
                  className="-mr-1 grid size-10 shrink-0 place-items-center rounded-full opacity-50 active:bg-ink/5"
                  onClick={async () => {
                    setBookmarks((all) => all.filter((x) => x.id !== b.id));
                    await supabase.from("bookmarks").delete().eq("id", b.id);
                  }}
                >
                  <XIcon className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Sheet>

      <Sheet open={panel === "type"} onClose={() => setPanel(null)} title="Reading comfort" tone={prefs.theme === "night" ? "dark" : "light"}>
        <div className="space-y-5">
          {/* Paper themes */}
          <div className="grid grid-cols-4 gap-2">
            {(Object.keys(THEMES) as Prefs["theme"][]).map((t) => (
              <button
                key={t}
                onClick={() => {
                  haptic("tick");
                  setPrefs({ theme: t });
                }}
                className="rounded-2xl py-3 text-xs font-medium transition-transform duration-150 active:scale-95 sm:text-sm"
                style={{
                  background: THEMES[t].bg,
                  color: THEMES[t].fg,
                  // inset, so the outline isn't clipped by the sheet's edge
                  boxShadow: optionOutlineShadow(prefs.theme === t, true),
                }}
              >
                {THEMES[t].label}
              </button>
            ))}
          </div>

          {/* Font size */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                haptic("tick");
                setPrefs({ size: Math.max(70, prefs.size - 10) });
              }}
              className="h-11 flex-1 rounded-2xl text-sm transition-transform duration-150 active:scale-95"
              style={{ background: "rgba(127,127,127,.12)" }}
            >
              A−
            </button>
            <span className="w-14 text-center text-sm tabular-nums">{prefs.size}%</span>
            <button
              onClick={() => {
                haptic("tick");
                setPrefs({ size: Math.min(180, prefs.size + 10) });
              }}
              className="h-11 flex-1 rounded-2xl text-lg transition-transform duration-150 active:scale-95"
              style={{ background: "rgba(127,127,127,.12)" }}
            >
              A+
            </button>
          </div>

          {/* Font family */}
          <div className="grid grid-cols-3 gap-2 text-sm">
            {(
              [
                ["book", "Book’s font"],
                ["serif", "Serif"],
                ["sans", "Sans"],
              ] as const
            ).map(([f, label]) => (
              <button
                key={f}
                onClick={() => {
                  haptic("tick");
                  setPrefs({ font: f });
                }}
                className="rounded-2xl py-3 transition-transform duration-150 active:scale-95"
                style={{
                  fontFamily:
                    f === "sans"
                      ? "ui-sans-serif, system-ui"
                      : f === "serif"
                        ? "ui-serif, Georgia"
                        : undefined,
                  background: "rgba(127,127,127,.12)",
                  boxShadow: optionOutlineShadow(prefs.font === f),
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Line spacing + warm paper texture */}
          <div className="space-y-2">
            <p className="text-xs font-medium opacity-60">Line spacing & feel</p>
            <div className="grid grid-cols-3 gap-2 text-xs font-medium">
              {(
                [
                  ["snug", "Snug"],
                  ["normal", "Book"],
                  ["airy", "Airy"],
                ] as ReadonlyArray<readonly [LineSpacing, string]>
              ).map(([sp, label]) => {
                const selected = (prefs.spacing ?? "normal") === sp;
                return (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => {
                      haptic("tick");
                      setPrefs({ spacing: sp });
                    }}
                    className="rounded-2xl py-2.5 transition-transform duration-150 active:scale-95"
                    style={{
                      background: "rgba(127,127,127,.12)",
                      boxShadow: optionOutlineShadow(selected),
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs font-medium">
              <button
                type="button"
                aria-pressed={!!prefs.paperGrain}
                onClick={() => {
                  haptic("tick");
                  setPrefs({ paperGrain: !prefs.paperGrain });
                }}
                className="flex items-center justify-center gap-1.5 rounded-2xl py-2.5 transition-transform duration-150 active:scale-95"
                style={{
                  background: "rgba(127,127,127,.12)",
                  boxShadow: optionOutlineShadow(!!prefs.paperGrain),
                }}
              >
                <SparklesIcon className="size-3.5" /> Paper grain
              </button>
              <button
                type="button"
                aria-pressed={ambience.pageSound}
                onClick={() => {
                  haptic("tick");
                  const next = !ambience.pageSound;
                  updateAmbience({ pageSound: next });
                  if (next) audioRef.current?.playPageWhisper();
                }}
                className="flex items-center justify-center gap-1.5 rounded-2xl py-2.5 transition-transform duration-150 active:scale-95"
                style={{
                  background: "rgba(127,127,127,.12)",
                  boxShadow: optionOutlineShadow(ambience.pageSound),
                }}
              >
                <Volume2Icon className="size-3.5" /> Page whisper
              </button>
            </div>
          </div>

          {/* Reading flow (Pages vs Scroll) & Page turn transition */}
          <div className="space-y-2">
            <p className="text-xs font-medium opacity-60">Reading flow</p>
            <div className="grid grid-cols-2 gap-2 text-xs font-medium">
              {READING_FLOWS.map((fl) => {
                const selected = (prefs.flow ?? "paginated") === fl.id;
                return (
                  <button
                    key={fl.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      haptic("tick");
                      setPrefs({ flow: fl.id });
                    }}
                    className="rounded-2xl py-2.5 transition-transform duration-150 active:scale-95"
                    style={{
                      background: "rgba(127,127,127,.12)",
                      boxShadow: optionOutlineShadow(selected),
                    }}
                  >
                    {fl.label}
                  </button>
                );
              })}
            </div>
          </div>

          {(prefs.flow ?? "paginated") === "paginated" && (
            <div className="space-y-2">
              <p className="text-xs font-medium opacity-60">Page transition</p>
              <div className="grid grid-cols-3 gap-2 text-xs font-medium">
                {PAGE_TRANSITIONS.map((tr) => {
                  const selected = (prefs.transition ?? "slide") === tr.id;
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        haptic("tick");
                        setPrefs({ transition: tr.id });
                      }}
                      className="rounded-2xl py-2.5 transition-transform duration-150 active:scale-95"
                      style={{
                        background: "rgba(127,127,127,.12)",
                        boxShadow: optionOutlineShadow(selected),
                      }}
                    >
                      {tr.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Line focus reading ruler */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium opacity-60">Line focus</p>
              {(prefs.lineFocus ?? "off") !== "off" && (
                <span className="text-[11px] opacity-55">Drag handle or ↑↓ keys</span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs font-medium">
              {LINE_FOCUS_OPTIONS.map((opt) => {
                const selected = (prefs.lineFocus ?? "off") === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      haptic("tick");
                      setPrefs({ lineFocus: opt.id as LineFocusSize });
                    }}
                    className="rounded-2xl py-2.5 transition-transform duration-150 active:scale-95"
                    style={{
                      background: "rgba(127,127,127,.12)",
                      boxShadow: optionOutlineShadow(selected),
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 100% offline procedural cozy reading ambience */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="flex items-center gap-1.5 text-xs font-medium opacity-60">
                <HeadphonesIcon className="size-3.5" /> Cozy ambience
              </p>
              {ambience.mode !== "off" && (
                <span className="text-[11px] opacity-60 tabular-nums">{Math.round(ambience.volume * 100)}%</span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs font-medium">
              {AMBIENCE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={ambience.mode === opt.id}
                  onClick={() => {
                    haptic("tick");
                    updateAmbience({ mode: opt.id as AmbienceMode });
                  }}
                  className="flex flex-col items-center justify-center rounded-2xl py-2.5 transition-transform duration-150 active:scale-95"
                  style={{
                    background: "rgba(127,127,127,.12)",
                    boxShadow: optionOutlineShadow(ambience.mode === opt.id),
                  }}
                >
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
            {ambience.mode !== "off" && (
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={ambience.volume}
                onChange={(e) => updateAmbience({ volume: parseFloat(e.target.value) })}
                aria-label="Ambience volume"
                className="w-full accent-lemon-deep"
              />
            )}
          </div>

          {/* Soft personal daily reading rhythm */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-xs font-medium opacity-75">
                <RitualRing fraction={ritualProgress.fraction} done={ritualProgress.done} size={18} strokeWidth={2.5} />
                <span>Daily reading rhythm</span>
              </p>
              <span className="text-[11px] opacity-60 tabular-nums">{ritualProgress.label}</span>
            </div>
            <RitualPicker goal={ritualGoal} onChange={updateRitualGoal} compact />
          </div>
        </div>
      </Sheet>

      {partner && (
        <Sheet
          open={panel === "live"}
          onClose={() => setPanel(null)}
          title={`Reading with ${partner.name}`}
          tone={prefs.theme === "night" ? "dark" : "light"}
        >
          {partnerHere && (
            <div className="space-y-3">
              <QuickReactStrip
                label={`Toss a live spark to ${partner.name}`}
                onReact={(emoji) => {
                  tossReaction(emoji);
                  setPanel(null);
                }}
              />
              <button
                onClick={() => partnerPos && jumpTo(partnerPos.cfi)}
                className="w-full rounded-2xl bg-lemon px-4 py-3.5 text-left font-semibold text-on-lemon transition-transform duration-150 active:scale-[0.98]"
              >
                Go to {partner.name}’s page
              </button>
              <button
                disabled={partnerFollowingMe}
                onClick={() => {
                  setFollowing((f) => !f);
                  setPanel(null);
                  if (!following && partnerPos) viewRef.current?.goTo(partnerPos.cfi);
                }}
                className="w-full rounded-2xl px-4 py-3.5 text-left font-semibold transition-transform duration-150 active:scale-[0.98] disabled:opacity-50"
                style={{ background: "rgba(127,127,127,.12)" }}
              >
                {following
                  ? "Stop following"
                  : `Follow ${partner.name}’s page turns`}
                {partnerFollowingMe && (
                  <span className="block text-xs font-normal opacity-70">{partner.name} is following you</span>
                )}
              </button>
            </div>
          )}
        </Sheet>
      )}
    </div>
  );
}

const ChromeButton = memo(function ChromeButton({
  icon: Icon,
  label,
  onClick,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex h-14 flex-col items-center justify-center gap-1 rounded-full transition-transform active:scale-95 active:bg-black/5 disabled:opacity-40"
    >
      <Icon className="size-5" strokeWidth={1.8} />
      <span className="max-w-full truncate px-1 leading-none">{label}</span>
    </button>
  );
});

const ProgressTrack = memo(function ProgressTrack({
  me,
  partner,
  markers,
  onSeek,
  onPartner,
  muted,
}: {
  me: { color: string; fraction: number };
  partner: { color: string; fraction: number; name: string } | null;
  markers: readonly TrackMarker[];
  onSeek: (f: number) => void;
  onPartner: () => void;
  muted: string;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const value = drag ?? me.fraction;
  return (
    <div>
      <div className="relative h-9">
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full" style={{ background: "rgba(127,127,127,.2)" }}>
          <div className="h-full rounded-full" style={{ width: pct(value), background: me.color }} />
          {/* Treasure-map dots: unlocked notes in color, spoiler-locked partner notes as faint golden sparks */}
          {markers.map((m) => (
            <span
              key={m.key}
              aria-hidden
              className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${
                m.locked ? "size-1.5 opacity-60 ring-1 ring-white/60" : "size-2"
              }`}
              style={{
                left: `clamp(4px, ${pct(m.fraction)}, calc(100% - 4px))`,
                background: m.color,
              }}
            />
          ))}
        </div>
        {partner && (
          <button
            onClick={onPartner}
            className="absolute top-1/2 z-10 -translate-x-1/2 -translate-y-[calc(50%+16px)] transition-transform duration-150 active:scale-90"
            style={{ left: `clamp(12px, ${pct(partner.fraction)}, calc(100% - 12px))` }}
            aria-label={`Jump to ${partner.name}`}
          >
            <BotHead color={partner.color} size={24} mood="reading" />
          </button>
        )}
        <input
          type="range"
          min={0}
          max={1}
          step={0.0005}
          value={value}
          onChange={(e) => setDrag(parseFloat(e.target.value))}
          onPointerUp={() => {
            if (drag !== null) onSeek(drag);
            setDrag(null);
          }}
          onKeyUp={() => {
            if (drag !== null) onSeek(drag);
            setDrag(null);
          }}
          className="absolute inset-0 w-full cursor-pointer opacity-0"
          aria-label="Position in book"
        />
        <div
          className="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-xs"
          style={{ left: pct(value), background: me.color }}
        />
      </div>
      <div className="flex justify-between gap-3 text-[11px] tabular-nums" style={{ color: muted }}>
        <span className="shrink-0">You · {pct(value)}</span>
        {partner && (
          <span className="min-w-0 truncate">{partner.name} · {pct(partner.fraction)}</span>
        )}
      </div>
    </div>
  );
});

const TocList = memo(function TocList({
  items,
  current,
  onGo,
  depth = 0,
}: {
  items: TocItem[];
  current: string | null;
  onGo: (href: string) => void;
  depth?: number;
}) {
  return (
    <ul className={depth ? "ml-4" : ""}>
      {items.map((it, i) => (
        <li key={`${it.href}-${i}`}>
          <button
            onClick={() => onGo(it.href)}
            className={`w-full rounded-xl px-3 py-2.5 text-left text-[15px] ${current === it.label?.trim() ? "bg-lemon/30 font-semibold" : ""}`}
          >
            {it.label?.trim()}
          </button>
          {it.subitems?.length ? (
            <TocList items={it.subitems} current={current} onGo={onGo} depth={depth + 1} />
          ) : null}
        </li>
      ))}
    </ul>
  );
});
