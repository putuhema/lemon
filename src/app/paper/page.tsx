"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  BookAIcon,
  ChevronLeftIcon,
  CopyIcon,
  FileTextIcon,
  FocusIcon,
  HeadphonesIcon,
  LockIcon,
  MessageCircleIcon,
  MessageSquareQuoteIcon,
  PenToolIcon,
  SearchIcon,
  StickyNoteIcon,
  Trash2Icon,
  ZoomInIcon,
} from "lucide-react";
import { useLemon } from "@/lib/lemon";
import { supabase } from "@/lib/supabase";
import { isOffline } from "@/lib/offline";
import { haptic } from "@/lib/haptics";
import { pct } from "@/lib/format";
import { glass, glassDense } from "@/lib/glass";
import { PAPERS_BUCKET } from "@/lib/papers";
import { isDark } from "@/lib/theme";
import { nextPaperSelection, resetPaperOverlays, type LineFocusSize } from "@/lib/readerStyle";
import { countBy, groupBy } from "@/lib/collections";
import {
  formatNotesAsMarkdown,
  HIGHLIGHT_SWATCHES,
  resolveHighlightColor,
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
import type {
  HighlightStyle,
  InkStroke,
  PageDoodle,
  PaperBody,
  PaperNote,
  PaperProgress,
  Reply,
  StickyColor,
  StickyNote,
} from "@/lib/types";
import { extractLookupWord, isLookupCandidate } from "@/lib/dictionary";
import { htmlToReadableText } from "@/lib/kokoroTts";
import { BotHead } from "@/components/BotHead";
import { ConfirmButton } from "@/components/ConfirmButton";
import { DictionarySheet, type DictionaryTarget } from "@/components/DictionarySheet";
import { LineFocusOverlay } from "@/components/LineFocusOverlay";
import { ListenPlayer } from "@/components/ListenPlayer";
import { DoodleSvg, type StudioTool } from "@/components/DoodleCanvas";
import { InkToolbar } from "@/components/InkToolbar";
import { LemonMark } from "@/components/LemonMark";
import { AnnotationThread, HighlightActionBar, NoteComposer } from "@/components/Notes";
import { QuoteCard } from "@/components/QuoteCard";
import { Sheet } from "@/components/Sheet";
import { StickyNoteCard, StickyNoteEditor } from "@/components/StickyNoteCard";
import { PdfViewer } from "@/components/journal/PdfViewer";
import { ArticleViewer } from "@/components/journal/ArticleViewer";
import type { PaperSelection, PaperViewerHandle, Place } from "@/components/journal/types";

/** Partner notes unlock once you've read up to them (a little wiggle room for different screens). */
const SPOILER_SLACK = 0.01;
/** Scrolled this far: the paper counts as finished. */
const FINISHED_AT = 0.97;

export default function PaperPage() {
  return (
    <Suspense>
      <ForPaper />
    </Suspense>
  );
}

/** A fresh reader for each paper (Next keeps visited pages alive, so state would carry over otherwise). */
function ForPaper() {
  const params = useSearchParams();
  const id = params.get("p") ?? "";
  // join=1: open at your partner's place. note=<id>: open at that highlight, with its thread.
  const join = params.get("join") === "1";
  const noteId = params.get("note");
  return <PaperReader key={`${id}:${join}:${noteId}`} id={id} join={join} noteId={noteId} />;
}

function PaperReader({ id, join, noteId }: { id: string; join: boolean; noteId: string | null }) {
  const { me, partner, partnerActivity, setActivity, toast, colorOf, nameOf } = useLemon();

  const viewerRef = useRef<PaperViewerHandle>(null);
  const [paper, setPaper] = useState<PaperBody | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [initial, setInitial] = useState<Place>({ page: 1, fraction: 0 });
  const [place, setPlace] = useState<Place>({ page: 1, fraction: 0 });
  const [maxFraction, setMaxFraction] = useState(0);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [partnerProg, setPartnerProg] = useState<PaperProgress | null>(null);
  const [notes, setNotes] = useState<PaperNote[]>([]);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [stickies, setStickies] = useState<StickyNote[]>([]);
  const [doodles, setDoodles] = useState<PageDoodle[]>([]);
  const [selection, setSelection] = useState<PaperSelection | null>(null);
  const [composer, setComposer] = useState(false);
  const [openIds, setOpenIds] = useState<string[] | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [notesFilter, setNotesFilter] = useState<"all" | "highlights" | "stickies">("all");
  const [notesQuery, setNotesQuery] = useState("");
  const [cardFor, setCardFor] = useState<PaperNote | null>(null);
  const [listenOpen, setListenOpen] = useState(false);
  const [listenFromText, setListenFromText] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  // Highlight preferences (color + style)
  const [hlColor, setHlColor] = useState<string>(HIGHLIGHT_SWATCHES[0].hex);
  const [hlStyle, setHlStyle] = useState<HighlightStyle>("highlight");

  // Markup studio state (pen, doodle highlighter, sticky note placement, eraser)
  const [studioActive, setStudioActive] = useState(false);
  const [studioTool, setStudioTool] = useState<StudioTool>("highlighter");
  const [inkColor, setInkColor] = useState<string>(HIGHLIGHT_SWATCHES[0].hex);
  const [inkSize, setInkSize] = useState<number>(4.5);
  const [stickyColor, setStickyColor] = useState<StickyColor>("lemon");
  const [undoStack, setUndoStack] = useState<Array<{ page: number; fraction: number; strokes: InkStroke[] }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ page: number; fraction: number; strokes: InkStroke[] }>>([]);

  // Dictionary lookup & line focus state
  const [dictMode, setDictMode] = useState(false);
  const [dictTarget, setDictTarget] = useState<DictionaryTarget | null>(null);
  const [lineFocus, setLineFocus] = useState<LineFocusSize>("off");

  // Sticky editor modal
  const [editingSticky, setEditingSticky] = useState<StickyNote | null>(null);
  const [draftStickyPos, setDraftStickyPos] = useState<{
    page: number;
    x: number;
    y: number;
    fraction: number;
    initialBody?: string;
  } | null>(null);

  // Refs for callbacks that outlive a render
  const placeRef = useRef<Place>({ page: 1, fraction: 0 });
  const maxRef = useRef(0);
  const finishedRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composerRef = useRef(false);
  const doodlesRef = useRef<PageDoodle[]>([]);
  useEffect(() => {
    composerRef.current = composer;
    doodlesRef.current = doodles;
  });

  // Next keeps this page alive (hidden) after you leave it. Close what was open, so a hidden
  // selection bar can't save a highlight and you come back to a clean page.
  useLayoutEffect(
    () => () => {
      const clean = resetPaperOverlays<PaperSelection, PaperNote>();
      setSelection(clean.selection);
      setComposer(clean.composer);
      setOpenIds(clean.openIds);
      setNotesOpen(clean.notesOpen);
      setCardFor(clean.cardFor);
      setStudioActive(false);
      setDictMode(false);
      setDictTarget(null);
      setLineFocus("off");
      setEditingSticky(null);
      setDraftStickyPos(null);
    },
    [],
  );

  // ---- Load ------------------------------------------------------------------
  useEffect(() => {
    if (!me || !id) return;
    let cancelled = false;
    (async () => {
      const [p, pr, n, st, dd] = await Promise.all([
        supabase.from("papers").select("*").eq("id", id).single(),
        supabase.from("paper_progress").select("*").eq("paper_id", id),
        supabase.from("annotations").select("*").eq("paper_id", id).order("fraction"),
        loadStickyNotes({ paperId: id }),
        loadPageDoodles({ paperId: id }),
      ]);
      if (cancelled) return;
      if (!p.data) {
        setStatus("error");
        return;
      }
      const body = p.data as PaperBody;
      const all = (pr.data ?? []) as PaperProgress[];
      const mine = all.find((x) => x.reader_id === me.id);
      const theirs = all.find((x) => x.reader_id !== me.id) ?? null;
      setPartnerProg(theirs);
      const list = enrichAnnotations((n.data ?? []) as PaperNote[]);
      setNotes(list);
      setStickies(st);
      setDoodles(dd);
      // Replies are only needed once a note thread is opened, so don't block rendering the paper on them
      if (list.length) {
        supabase
          .from("replies")
          .select("*")
          .in("annotation_id", list.map((x) => x.id))
          .order("created_at")
          .then(({ data }) => !cancelled && setReplies((data ?? []) as Reply[]));
      }
      if (mine) {
        maxRef.current = mine.max_fraction;
        finishedRef.current = mine.finished_at;
        setMaxFraction(mine.max_fraction);
      }
      const target = noteId ? list.find((x) => x.id === noteId) : undefined;
      const start = target
        ? { page: target.page ?? 1, fraction: target.fraction }
        : join && theirs
          ? { page: theirs.page, fraction: theirs.fraction }
          : mine
            ? { page: mine.page, fraction: mine.fraction }
            : null;
      if (start) {
        placeRef.current = start;
        setInitial(start);
        setPlace(start);
      }
      if (join && theirs && partner) toast(`On ${partner.name}’s page`);
      if (body.kind === "pdf" && body.file_path) {
        const { data } = await supabase.storage.from(PAPERS_BUCKET).createSignedUrl(body.file_path, 60 * 60 * 6);
        if (cancelled) return;
        if (!data?.signedUrl) {
          setStatus("error");
          return;
        }
        setPdfUrl(data.signedUrl);
      }
      setPageCount(body.page_count);
      setPaper(body);
      setStatus("ready");
    })();
    return () => {
      cancelled = true;
    };
    // Only when the paper or the reader changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, me]);

  // Opened at a highlight: show its thread once the paper is on screen
  useEffect(() => {
    if (status !== "ready" || !noteId) return;
    const t = setTimeout(() => setOpenIds([noteId]), 700);
    return () => clearTimeout(t);
  }, [status, noteId]);

  // ---- Live: notes, replies, stickies, doodles, and your partner's place -------
  useEffect(() => {
    if (!me || !partner || !id) return;
    const ch = supabase
      .channel(`paper:${id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "annotations", filter: `paper_id=eq.${id}` }, ({ new: n }) => {
        const note = enrichAnnotation(n as PaperNote);
        setNotes((all) => [...all.filter((x) => x.id !== note.id), note]);
        if (note.reader_id === partner.id && note.fraction <= Math.max(maxRef.current, placeRef.current.fraction) + SPOILER_SLACK) {
          toast(`${partner.name} ${note.note ? "left a note" : "highlighted something"}${note.emoji ? ` ${note.emoji}` : ""}`);
          haptic("bump");
        }
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "annotations", filter: `paper_id=eq.${id}` }, ({ new: n }) =>
        setNotes((all) => all.map((x) => (x.id === n.id ? enrichAnnotation(n as PaperNote) : x))),
      )
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "annotations" }, ({ old }) =>
        setNotes((all) => all.filter((x) => x.id !== old.id)),
      )
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "replies" }, ({ new: r }) =>
        setReplies((all) => [...all.filter((x) => x.id !== r.id), r as Reply]),
      )
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "replies" }, ({ old }) =>
        setReplies((all) => all.filter((x) => x.id !== old.id)),
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "sticky_notes", filter: `paper_id=eq.${id}` }, (e) => {
        if (e.eventType === "DELETE") {
          setStickies((all) => all.filter((x) => x.id !== (e.old as { id: string }).id));
        } else {
          const s = e.new as StickyNote;
          setStickies((all) => [s, ...all.filter((x) => x.id !== s.id)]);
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "page_doodles", filter: `paper_id=eq.${id}` }, (e) => {
        if (e.eventType === "DELETE") {
          setDoodles((all) => all.filter((x) => x.id !== (e.old as { id: string }).id));
        } else {
          const d = e.new as PageDoodle;
          setDoodles((all) => [...all.filter((x) => x.id !== d.id), d]);
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "paper_progress", filter: `paper_id=eq.${id}` }, ({ new: p }) => {
        if ((p as PaperProgress)?.reader_id === partner.id) setPartnerProg(p as PaperProgress);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [id, me, partner, toast]);

  // Tell your partner you're in this paper
  useEffect(() => {
    if (id) setActivity({ bookId: `paper:${id}`, following: false });
  }, [id, setActivity]);
  useEffect(() => () => setActivity({ bookId: null, following: false }), [setActivity]);
  const partnerHere = partnerActivity?.bookId === `paper:${id}`;

  // ---- Saving your place --------------------------------------------------------
  const saveNow = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (!me || !id || !dirtyRef.current || isOffline()) return;
    dirtyRef.current = false;
    const p = placeRef.current;
    await supabase.from("paper_progress").upsert({
      reader_id: me.id,
      paper_id: id,
      page: p.page,
      fraction: p.fraction,
      max_fraction: maxRef.current,
      finished_at: finishedRef.current,
      updated_at: new Date().toISOString(),
    });
  }, [me, id]);

  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && saveNow();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      saveNow();
    };
  }, [saveNow]);

  const onProgress = useCallback(
    (p: Place) => {
      placeRef.current = p;
      setPlace(p);
      if (p.fraction > maxRef.current) {
        maxRef.current = p.fraction;
        setMaxFraction(p.fraction);
      }
      if (p.fraction >= FINISHED_AT && !finishedRef.current) {
        finishedRef.current = new Date().toISOString();
        haptic("success");
        toast("Finished");
      }
      dirtyRef.current = true;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(saveNow, 1500);
    },
    [saveNow, toast],
  );

  const onPageCount = useCallback(
    (n: number) => {
      setPageCount(n);
      if (paper && paper.page_count !== n) supabase.from("papers").update({ page_count: n }).eq("id", paper.id).then();
    },
    [paper],
  );

  const onSelect = useCallback((s: PaperSelection | null) => {
    // Writing a note moves the focus, which clears the page selection: keep what was selected
    setSelection((cur) => nextPaperSelection(cur, s, composerRef.current));
  }, []);

  const onNoteTap = useCallback((ids: string[]) => {
    haptic("tick");
    setOpenIds(ids);
  }, []);

  // ---- Doodle strokes save + undo/redo -----------------------------------------
  const commitPageStrokes = useCallback(
    (page: number, fraction: number, nextStrokes: InkStroke[], recordHistory = true) => {
      if (!me) return;
      const existing = doodlesRef.current.find((d) => d.reader_id === me.id && (d.page ?? 1) === page);
      if (recordHistory) {
        setUndoStack((u) => [...u.slice(-24), { page, fraction, strokes: existing?.strokes ?? [] }]);
        setRedoStack([]);
      }
      if (nextStrokes.length === 0) {
        setDoodles((all) => all.filter((d) => !(d.reader_id === me.id && (d.page ?? 1) === page)));
      } else {
        const optimistic: PageDoodle = existing
          ? { ...existing, strokes: nextStrokes, updated_at: new Date().toISOString() }
          : {
              id: `temp-${page}`,
              reader_id: me.id,
              book_id: null,
              paper_id: id,
              cfi: null,
              page,
              fraction,
              strokes: nextStrokes,
              updated_at: new Date().toISOString(),
            };
        setDoodles((all) => [
          ...all.filter((d) => !(d.reader_id === me.id && (d.page ?? 1) === page)),
          optimistic,
        ]);
      }
      upsertPageDoodle({
        id: existing && !existing.id.startsWith("temp-") ? existing.id : undefined,
        reader_id: me.id,
        paper_id: id,
        page,
        fraction,
        strokes: nextStrokes,
      }).then((saved) => {
        if (!saved) return;
        setDoodles((all) => [
          ...all.filter((d) => !(d.reader_id === me.id && (d.page ?? 1) === page) && d.id !== saved.id),
          saved,
        ]);
      });
    },
    [id, me],
  );

  const handleUndo = useCallback(() => {
    if (!undoStack.length || !me) return;
    const prev = undoStack[undoStack.length - 1];
    const current = doodlesRef.current.find((d) => d.reader_id === me.id && (d.page ?? 1) === prev.page);
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, { page: prev.page, fraction: prev.fraction, strokes: current?.strokes ?? [] }]);
    commitPageStrokes(prev.page, prev.fraction, prev.strokes, false);
  }, [undoStack, me, commitPageStrokes]);

  const handleRedo = useCallback(() => {
    if (!redoStack.length || !me) return;
    const next = redoStack[redoStack.length - 1];
    const current = doodlesRef.current.find((d) => d.reader_id === me.id && (d.page ?? 1) === next.page);
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, { page: next.page, fraction: next.fraction, strokes: current?.strokes ?? [] }]);
    commitPageStrokes(next.page, next.fraction, next.strokes, false);
  }, [redoStack, me, commitPageStrokes]);

  const handleClearCurrentPage = useCallback(() => {
    const p = paper?.kind === "pdf" ? place.page : 1;
    commitPageStrokes(p, place.fraction, [], true);
    toast("Page doodles cleared");
  }, [paper?.kind, place.page, place.fraction, commitPageStrokes, toast]);

  // ---- Sticky Note actions -----------------------------------------------------
  const onPlaceSticky = useCallback((page: number, x: number, y: number, fraction: number) => {
    setEditingSticky(null);
    setDraftStickyPos({ page, x, y, fraction });
  }, []);

  const onOpenSticky = useCallback((sticky: StickyNote) => {
    setDraftStickyPos(null);
    setEditingSticky(sticky);
  }, []);

  const onMoveSticky = useCallback((stickyId: string, x: number, y: number) => {
    setStickies((all) => all.map((s) => (s.id === stickyId ? { ...s, x, y } : s)));
    void updateStickyNote(stickyId, { x, y });
  }, []);

  // ---- Visible annotations, stickies, doodles (with spoiler protection) --------
  const seenUpTo = Math.max(maxFraction, place.fraction);
  const visible = useMemo(
    () => notes.filter((n) => n.reader_id === me?.id || n.fraction <= seenUpTo + SPOILER_SLACK),
    [notes, seenUpTo, me?.id],
  );
  const visibleStickies = useMemo(
    () => stickies.filter((s) => s.reader_id === me?.id || s.fraction <= seenUpTo + SPOILER_SLACK),
    [stickies, seenUpTo, me?.id],
  );
  const visibleDoodles = useMemo(
    () => doodles.filter((d) => d.reader_id === me?.id || d.fraction <= seenUpTo + SPOILER_SLACK),
    [doodles, seenUpTo, me?.id],
  );
  const lockedCount = notes.length - visible.length;
  const repliesByAnnId = useMemo(() => groupBy(replies, (r) => r.annotation_id), [replies]);
  const replyCountByAnnId = useMemo(() => countBy(replies, (r) => r.annotation_id), [replies]);
  const openList = useMemo(() => {
    if (!openIds?.length) return [];
    const idSet = new Set(openIds);
    return visible.filter((n) => idSet.has(n.id));
  }, [visible, openIds]);

  const currentPageHasStrokes = useMemo(() => {
    const p = paper?.kind === "pdf" ? place.page : 1;
    return doodles.some((d) => d.reader_id === me?.id && (d.page ?? 1) === p && d.strokes.length > 0);
  }, [doodles, me?.id, paper?.kind, place.page]);

  async function createNote({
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
    const s = selection;
    if (!s || !me) return;
    haptic("success");
    viewerRef.current?.clearSelection();
    setSelection(null);
    setComposer(false);
    const { data, error } = await insertAnnotationResilient<PaperNote>(
      {
        paper_id: id,
        reader_id: me.id,
        fraction: s.fraction,
        quote: s.quote,
        note: note?.trim() || null,
        emoji: emoji ?? null,
        page: s.page ?? null,
        rects: s.rects ?? null,
        start_offset: s.range?.start ?? null,
        end_offset: s.range?.end ?? null,
      },
      {
        color,
        style,
        tags: tags?.length ? tags : null,
        doodle: doodle?.length ? doodle : null,
      },
    );
    if (error || !data) return toast(isOffline() ? "You’re offline. Try again when connected." : "Couldn’t save");
    setNotes((all) => [...all.filter((x) => x.id !== data.id), data]);
  }

  // Filtered items in the Notes sheet
  const q = notesQuery.trim().toLowerCase();
  const filteredNotes = useMemo(
    () =>
      visible.filter(
        (n) =>
          !q ||
          n.quote.toLowerCase().includes(q) ||
          (n.note ?? "").toLowerCase().includes(q) ||
          (n.tags ?? []).some((t) => t.toLowerCase().includes(q)),
      ),
    [visible, q],
  );
  const filteredStickies = useMemo(
    () => visibleStickies.filter((s) => !q || s.body.toLowerCase().includes(q)),
    [visibleStickies, q],
  );

  const exportMarkdown = () => {
    if (!paper) return;
    const md = formatNotesAsMarkdown({
      title: paper.title,
      subtitle: [paper.source, paper.byline].filter(Boolean).join(" · ") || null,
      highlights: visible.map((n) => ({
        quote: n.quote,
        note: n.note,
        emoji: n.emoji,
        tags: n.tags,
        where: n.page ? `p. ${n.page}` : pct(n.fraction),
        author: nameOf(n.reader_id),
        doodle: n.doodle,
      })),
      stickies: visibleStickies.map((s) => ({
        body: s.body,
        emoji: s.emoji,
        where: s.page ? `p. ${s.page}` : pct(s.fraction),
        author: nameOf(s.reader_id),
        doodle: s.doodle,
      })),
    });
    navigator.clipboard?.writeText(md);
    haptic("success");
    toast("Copied notes as Markdown");
  };

  const onWordTap = useCallback(
    (hit: { word: string; context: string; page?: number }) => {
      haptic("tap");
      setDictTarget({
        word: hit.word,
        context: hit.context,
        paperId: id,
        page: hit.page ?? placeRef.current.page,
      });
    },
    [id],
  );

  // ---- Render ---------------------------------------------------------------------
  if (!me) {
    return (
      <main className="grid min-h-dvh place-items-center">
        <LemonMark className="splash-mark size-24" />
      </main>
    );
  }
  if (status === "error" || !id) {
    return (
      <main className="grid min-h-dvh place-items-center px-8 text-center">
        <div>
          <FileTextIcon className="mx-auto size-10 text-muted" />
          <p className="mt-3 font-semibold">Couldn’t open this paper.</p>
          <Link href="/reading?tab=journals" className="mt-4 inline-block underline">Back to journals</Link>
        </div>
      </main>
    );
  }

  const dark = typeof document !== "undefined" && isDark();
  const partnerPlace =
    partner && partnerProg && partnerProg.fraction > 0
      ? { page: partnerProg.page, fraction: partnerProg.fraction, name: partner.name, color: partner.color }
      : null;
  const viewerProps = {
    meId: me.id,
    notes: visible,
    stickies: visibleStickies,
    doodles: visibleDoodles,
    studioActive,
    studioTool,
    inkColor,
    inkSize,
    dictMode,
    colorOf,
    initial,
    partner: partnerPlace,
    onProgress,
    onSelect,
    onNoteTap,
    onWordTap,
    onStrokesChange: commitPageStrokes,
    onPlaceSticky,
    onOpenSticky,
    onMoveSticky,
  };
  const where =
    paper?.kind === "pdf" ? `${place.page}${pageCount ? ` / ${pageCount}` : ""}` : pct(place.fraction);
  const totalNotesBadge = visible.length + visibleStickies.length;

  return (
    <main className="fixed inset-0 flex flex-col bg-cream">
      {/* Header */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-30 px-safe pt-[calc(env(safe-area-inset-top)+8px)]">
        <div className={`pointer-events-auto mx-auto flex h-12 max-w-2xl items-center gap-1 rounded-full pr-1.5 pl-1.5 ${glass}`}>
          <Link
            href="/reading?tab=journals"
            onClick={() => saveNow()}
            aria-label="Back to journals"
            className="grid size-9 shrink-0 place-items-center rounded-full active:bg-ink/5"
          >
            <ChevronLeftIcon className="size-5" />
          </Link>
          <p className="min-w-0 flex-1 truncate font-serif text-[15px] font-semibold">{paper?.title ?? "…"}</p>
          {partnerPlace && (
            <button
              onClick={() => {
                haptic("tap");
                viewerRef.current?.scrollToPlace(partnerPlace);
              }}
              aria-label={`Go to ${partnerPlace.name}’s place`}
              title={`Go to ${partnerPlace.name}’s place`}
              className="relative grid size-9 shrink-0 place-items-center rounded-full active:bg-ink/5"
            >
              <BotHead color={partnerPlace.color} size={24} mood={partnerHere ? "happy" : "idle"} />
              {partnerHere && (
                <span className="absolute right-1 bottom-1 size-2 rounded-full bg-leaf ring-2 ring-paper" />
              )}
            </button>
          )}
          {paper?.kind === "article" && paper.article_html && (
            <button
              onClick={() => {
                haptic("tap");
                setStudioActive(false);
                setListenFromText(null);
                setListenOpen((v) => !v);
              }}
              aria-label={listenOpen ? "Close listen player" : "Listen from here"}
              title="Listen from current scroll position (Kokoro AI voice)"
              aria-pressed={listenOpen}
              className={`grid size-9 shrink-0 place-items-center rounded-full transition-[background-color,transform] duration-150 active:scale-90 ${
                listenOpen ? "bg-lemon text-on-lemon" : "active:bg-ink/5"
              }`}
            >
              <HeadphonesIcon className="size-4.5" />
            </button>
          )}
          <button
            onClick={() => {
              haptic("tick");
              const order: LineFocusSize[] = ["off", "1", "3", "5"];
              const next = order[(order.indexOf(lineFocus) + 1) % order.length];
              setLineFocus(next);
              if (next !== "off") toast(`Line focus: ${next} ${next === "1" ? "line" : "lines"}`);
            }}
            aria-label={lineFocus === "off" ? "Turn on line focus" : `Line focus: ${lineFocus} lines`}
            title={lineFocus === "off" ? "Line focus ruler" : `Line focus: ${lineFocus} lines (click to cycle)`}
            aria-pressed={lineFocus !== "off"}
            className={`grid size-9 shrink-0 place-items-center rounded-full transition-[background-color,transform] duration-150 active:scale-90 ${
              lineFocus !== "off" ? "bg-lemon text-on-lemon" : "active:bg-ink/5"
            }`}
          >
            <FocusIcon className="size-4.5" />
          </button>
          <button
            onClick={() => {
              haptic("tap");
              setSelection(null);
              viewerRef.current?.clearSelection();
              setStudioActive(false);
              setDictMode((d) => !d);
            }}
            aria-label={dictMode ? "Exit tap-to-define mode" : "Tap any word for meaning"}
            title={dictMode ? "Exit tap-to-define mode" : "Tap any word for meaning (or Option+click)"}
            aria-pressed={dictMode}
            className={`grid size-9 shrink-0 place-items-center rounded-full transition-[background-color,transform] duration-150 active:scale-90 ${
              dictMode ? "bg-lemon text-on-lemon" : "active:bg-ink/5"
            }`}
          >
            <BookAIcon className="size-4.5" />
          </button>
          <button
            onClick={() => {
              haptic("tap");
              setSelection(null);
              viewerRef.current?.clearSelection();
              setDictMode(false);
              setStudioActive((a) => !a);
            }}
            aria-label={studioActive ? "Finish annotating" : "Doodle, highlight & sticky notes"}
            title={studioActive ? "Finish annotating" : "Doodle, highlight & sticky notes"}
            aria-pressed={studioActive}
            className={`grid size-9 shrink-0 place-items-center rounded-full transition-[background-color,transform] duration-150 active:scale-90 ${
              studioActive ? "bg-lemon text-on-lemon" : "active:bg-ink/5"
            }`}
          >
            <PenToolIcon className="size-4.5" />
          </button>
          <button
            onClick={() => {
              haptic("tick");
              setZoom((z) => [1.5, 2].find((level) => level > z + 0.01) ?? 1);
            }}
            aria-label={`Zoom (${Math.round(zoom * 10) / 10}×)`}
            className="flex h-9 min-w-9 shrink-0 items-center justify-center gap-1 rounded-full px-2 text-xs font-semibold tabular-nums active:bg-ink/5"
          >
            <ZoomInIcon className="size-4.5" />
            {zoom > 1 && `${Math.round(zoom * 10) / 10}×`}
          </button>
          <button
            onClick={() => setNotesOpen(true)}
            aria-label="Notes"
            className="flex h-9 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-semibold tabular-nums active:bg-ink/5"
          >
            <MessageSquareQuoteIcon className="size-4.5" />
            {totalNotesBadge > 0 && totalNotesBadge}
          </button>
        </div>
      </header>

      {status === "loading" || !paper ? (
        <div className="grid flex-1 place-items-center">
          <LemonMark className="splash-mark size-16" />
        </div>
      ) : paper.kind === "pdf" && pdfUrl ? (
        <PdfViewer
          ref={viewerRef}
          url={pdfUrl}
          pageCount={pageCount}
          zoom={zoom}
          onZoomChange={setZoom}
          onPageCount={onPageCount}
          {...viewerProps}
        />
      ) : (
        <ArticleViewer
          ref={viewerRef}
          html={paper.article_html ?? ""}
          title={paper.title}
          source={paper.source}
          byline={paper.byline}
          sourceUrl={paper.source_url}
          zoom={zoom}
          onZoomChange={setZoom}
          {...viewerProps}
        />
      )}

      {/* Where you are */}
      {status === "ready" && !selection && !studioActive && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex justify-center pb-[calc(env(safe-area-inset-bottom)+14px)]">
          <span className={`rounded-full px-3 py-1 text-xs font-medium tabular-nums text-muted ${glass}`}>{where}</span>
        </div>
      )}

      {/* PencilKit / GoodNotes-style markup studio toolbar */}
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
          hasStrokes={currentPageHasStrokes}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onClear={handleClearCurrentPage}
          onDone={() => setStudioActive(false)}
          dark={dark}
          hint={
            studioTool === "sticky"
              ? "Tap anywhere on the page to place a sticky note"
              : studioTool === "highlighter"
                ? "Draw freely to doodle-highlight"
                : undefined
          }
        />
      )}

      {/* Line focus reading ruler */}
      {status === "ready" && !studioActive && (
        <LineFocusOverlay
          size={lineFocus}
          fontSizePct={Math.round(zoom * 100)}
          spacing="normal"
          dark={dark}
          onClose={() => setLineFocus("off")}
        />
      )}

      {/* Tap-to-define mode indicator */}
      {dictMode && !dictTarget && (
        <div
          className={`sheet-in fixed left-1/2 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-full px-4 py-2 text-xs font-semibold ${glassDense}`}
          style={{ bottom: "calc(env(safe-area-inset-bottom) + 14px)" }}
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
          className={`fixed ${glassDense}`}
          color={hlColor}
          style={hlStyle}
          onColorChange={setHlColor}
          onStyleChange={setHlStyle}
          onHighlight={() => createNote({ color: hlColor, style: hlStyle })}
          onEmoji={(emoji) => createNote({ emoji, color: hlColor, style: hlStyle })}
          onNote={() => setComposer(true)}
          onListen={
            paper?.kind === "article" && paper.article_html
              ? () => {
                  haptic("tap");
                  const full = htmlToReadableText(paper.article_html!);
                  const idx = selection.quote ? full.indexOf(selection.quote.trim()) : -1;
                  const sliced = idx >= 0 ? full.slice(idx) : full;
                  viewerRef.current?.clearSelection();
                  setSelection(null);
                  setListenFromText(sliced);
                  setListenOpen(true);
                }
              : undefined
          }
          onDefine={
            isLookupCandidate(selection.quote)
              ? () => {
                  const word = extractLookupWord(selection.quote);
                  if (!word) return;
                  const page = selection.page ?? place.page;
                  viewerRef.current?.clearSelection();
                  setSelection(null);
                  setDictTarget({ word, paperId: id, page });
                }
              : undefined
          }
          onSticky={() => {
            const s = selection;
            viewerRef.current?.clearSelection();
            setSelection(null);
            const firstRect = s.rects?.[0];
            setEditingSticky(null);
            setDraftStickyPos({
              page: s.page ?? place.page,
              x: firstRect ? Math.min(0.86, Math.max(0.14, firstRect.x + firstRect.w * 0.5)) : 0.78,
              y: firstRect ? Math.min(0.9, Math.max(0.08, firstRect.y)) : Math.min(0.9, Math.max(0.08, s.fraction)),
              fraction: s.fraction,
              initialBody: `“${s.quote.slice(0, 140)}”\n`,
            });
          }}
          onCopy={() => {
            navigator.clipboard?.writeText(selection.quote);
            viewerRef.current?.clearSelection();
            setSelection(null);
            toast("Copied");
          }}
        />
      )}

      <DictionarySheet
        target={dictTarget}
        readerId={me.id}
        tone={dark ? "dark" : "light"}
        onClose={() => setDictTarget(null)}
        onToast={toast}
      />

      <NoteComposer
        open={composer && !!selection}
        quote={selection?.quote ?? ""}
        initialColor={hlColor}
        initialStyle={hlStyle}
        tone={dark ? "dark" : "light"}
        onCancel={() => {
          setComposer(false);
          setSelection(null);
        }}
        onSave={(draft) => {
          setHlColor(draft.color);
          setHlStyle(draft.style);
          createNote(draft);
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
        tone={dark ? "dark" : "light"}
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
              paper_id: id,
              page: draftStickyPos.page,
              x: draftStickyPos.x,
              y: draftStickyPos.y,
              fraction: draftStickyPos.fraction,
              ...data,
            });
            setStickies((all) => [created, ...all.filter((s) => s.id !== created.id)]);
            setDraftStickyPos(null);
            toast("Sticky note pinned");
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
      <Sheet open={openList.length > 0} onClose={() => setOpenIds(null)} tone={dark ? "dark" : "light"}>
        {openList.length > 0 && (
          <AnnotationThread
            list={openList}
            replies={repliesByAnnId.get(openList[0].id) ?? []}
            meId={me.id}
            colorOf={colorOf}
            nameOf={nameOf}
            dark={dark}
            onDeleted={(annId) => {
              setNotes((all) => all.filter((x) => x.id !== annId));
              if (openList.length <= 1) setOpenIds(null);
            }}
            onReply={(r) => setReplies((all) => [...all.filter((x) => x.id !== r.id), r])}
            onUpdated={(n) => setNotes((all) => all.map((x) => (x.id === n.id ? n : x)))}
            onError={toast}
            onCard={(n) => {
              setOpenIds(null);
              setCardFor(n);
            }}
          />
        )}
      </Sheet>

      <QuoteCard
        annotation={cardFor}
        book={paper ? { title: paper.title, author: paper.byline ?? paper.source } : null}
        me={me}
        partner={partner}
        onClose={() => setCardFor(null)}
      />

      {paper?.kind === "article" && paper.article_html && (
        <ListenPlayer
          open={listenOpen && !selection && !studioActive}
          title={paper.title}
          subtitle={paper.byline ?? paper.source}
          text={listenFromText ?? htmlToReadableText(paper.article_html)}
          initialFraction={listenFromText ? 0 : place.fraction}
          glassClass={glassDense}
          fg={dark ? "#eee6d3" : "#2E2A1F"}
          muted={dark ? "#9a917e" : "#7c7464"}
          onClose={() => {
            setListenOpen(false);
            setListenFromText(null);
          }}
        />
      )}

      {/* Upgraded Notes & Stickies Drawer */}
      <Sheet
        open={notesOpen}
        onClose={() => setNotesOpen(false)}
        tone={dark ? "dark" : "light"}
        title={
          <div className="flex items-center justify-between gap-2">
            <span>Notes</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setNotesOpen(false);
                  setDraftStickyPos({
                    page: place.page,
                    x: 0.78,
                    y: Math.min(0.85, Math.max(0.15, place.fraction || 0.25)),
                    fraction: place.fraction,
                  });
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
                  style={{ background: "rgba(127,127,127,0.12)" }}
                >
                  <CopyIcon className="size-3" /> Markdown
                </button>
              )}
            </div>
          </div>
        }
      >
        {/* Search + Filter */}
        <div className="mb-3 space-y-2">
          {totalNotesBadge > 0 && (
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 opacity-45" />
              <input
                value={notesQuery}
                onChange={(e) => setNotesQuery(e.target.value)}
                placeholder="Search notes, quotes, tags…"
                className="w-full rounded-full border border-current/12 bg-ink/5 py-2 pr-3 pl-9 text-sm outline-none focus:border-lemon-deep"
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
                  notesFilter === key ? "bg-lemon font-semibold text-on-lemon" : "bg-ink/5 opacity-70"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {totalNotesBadge === 0 && (
          <p className="py-4 text-center text-sm text-muted">
            Select text to highlight, or tap the pen icon to doodle & drop sticky notes.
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
                sourceLabel={s.page ? `Page ${s.page}` : pct(s.fraction)}
                dark={dark}
                onOpen={() => {
                  setNotesOpen(false);
                  viewerRef.current?.scrollToPlace({ page: s.page ?? 1, fraction: s.fraction });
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
            filteredNotes.map((n) => {
              const swatch = resolveHighlightColor(n.color, colorOf(n.reader_id));
              return (
                <div key={n.id} className="relative">
                  <button
                    onClick={() => {
                      setNotesOpen(false);
                      viewerRef.current?.scrollToNote(n);
                      setTimeout(() => setOpenIds([n.id]), 450);
                    }}
                    className={`block w-full rounded-2xl bg-ink/5 p-3 text-left ${n.reader_id === me.id ? "pr-12" : ""}`}
                  >
                    <div className="flex items-center gap-2 text-xs text-muted">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: swatch }} />
                      <BotHead color={colorOf(n.reader_id)} size={18} />
                      <span className="min-w-0 truncate tabular-nums">
                        {nameOf(n.reader_id)} · {n.page ? `p. ${n.page}` : pct(n.fraction)}
                      </span>
                      {n.emoji && <span className="ml-auto shrink-0 text-base">{n.emoji}</span>}
                    </div>
                    <p
                      className="mt-1.5 line-clamp-3 border-l-2 pl-2.5 font-serif text-[15px] leading-snug italic break-words [overflow-wrap:anywhere]"
                      style={{ borderColor: swatch }}
                    >
                      “{n.quote}”
                    </p>
                    {n.note && <p className="mt-1.5 line-clamp-3 text-sm break-words [overflow-wrap:anywhere]">{n.note}</p>}
                    {n.doodle && n.doodle.length > 0 && (
                      <div className="mt-2 h-20 overflow-hidden rounded-xl border border-current/10 bg-white/50 dark:bg-black/20">
                        <DoodleSvg strokes={n.doodle} aspect={0.35} dark={dark} />
                      </div>
                    )}
                    {n.tags && n.tags.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {n.tags.map((t) => (
                          <span key={t} className="rounded-full bg-lemon/30 px-2 py-0.5 text-[10.5px] font-medium">
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}
                    {(replyCountByAnnId.get(n.id) ?? 0) > 0 && (
                      <p className="mt-1 flex items-center gap-1 text-xs tabular-nums text-muted">
                        <MessageCircleIcon className="size-3.5" /> {replyCountByAnnId.get(n.id)}
                      </p>
                    )}
                  </button>
                  {n.reader_id === me.id && (
                    <ConfirmButton
                      ariaLabel="Delete highlight"
                      confirmLabel="Delete?"
                      className="absolute top-2 right-2 grid h-8 min-w-8 place-items-center rounded-full px-2 text-xs font-semibold text-muted"
                      onConfirm={async () => {
                        const { error } = await supabase.from("annotations").delete().eq("id", n.id);
                        if (error) return toast(isOffline() ? "You’re offline" : "Couldn’t delete");
                        setNotes((all) => all.filter((x) => x.id !== n.id));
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
    </main>
  );
}
