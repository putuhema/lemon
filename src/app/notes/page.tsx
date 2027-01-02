"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowUpRightIcon,
  BookAIcon,
  BookOpenIcon,
  CheckSquareIcon,
  CloudOffIcon,
  CopyIcon,
  Heading2Icon,
  ListIcon,
  PenToolIcon,
  PinIcon,
  PlusIcon,
  QuoteIcon,
  SearchIcon,
  SparklesIcon,
  StickyNoteIcon,
  Trash2Icon,
  TypeIcon,
  Volume2Icon,
} from "lucide-react";
import { LayoutGroup, motion, MotionConfig } from "motion/react";
import { useLemon } from "@/lib/lemon";
import { supabase } from "@/lib/supabase";
import { useOffline } from "@/lib/offline";
import { haptic } from "@/lib/haptics";
import { pct, timeAgo } from "@/lib/format";
import { isDark } from "@/lib/theme";
import {
  formatNotesAsMarkdown,
  HIGHLIGHT_SWATCHES,
  QUICK_TAGS,
  resolveHighlightColor,
  resolveStickyPalette,
  STICKY_COLORS,
  STICKY_PALETTES,
  toggleChecklistLine,
} from "@/lib/notetaking";
import {
  createNotebookNote,
  createStickyNote,
  deleteNotebookNote,
  deleteStickyNote,
  enrichAnnotations,
  loadNotebookNotes,
  loadStickyNotes,
  updateNotebookNote,
  updateStickyNote,
} from "@/lib/notesStore";
import {
  cycleVocabStatus,
  formatVocabAsMarkdown,
  normalizeWord,
  pronounceWord,
  VOCAB_STATUS_META,
} from "@/lib/dictionary";
import { deleteVocabWord, loadVocabWords, updateVocabWord } from "@/lib/vocabStore";
import type { Book, InkStroke, NotebookNote, Paper, StickyColor, StickyNote, VocabStatus, VocabWord } from "@/lib/types";
import { AppNav } from "@/components/AppNav";
import { BotHead } from "@/components/BotHead";
import { ConfirmButton } from "@/components/ConfirmButton";
import { DictionarySheet, type DictionaryTarget } from "@/components/DictionarySheet";
import { DoodlePad, DoodleSvg } from "@/components/DoodleCanvas";
import { NotMember, Splash } from "@/components/Gate";
import { Sheet } from "@/components/Sheet";
import { StickyBody, StickyNoteCard, StickyNoteEditor } from "@/components/StickyNoteCard";
import { VocabReviewSheet } from "@/components/VocabReviewSheet";

type NotesTab = "notebook" | "stickies" | "highlights" | "words";

type UnifiedHighlight = {
  id: string;
  reader_id: string;
  book_id: string | null;
  paper_id: string | null;
  cfi: string | null;
  page: number | null;
  fraction: number;
  quote: string;
  note: string | null;
  emoji: string | null;
  chapter: string | null;
  color?: string | null;
  style?: "highlight" | "underline" | "squiggly" | "strikethrough" | null;
  tags?: string[] | null;
  doodle?: InkStroke[] | null;
  created_at: string;
};

export default function NotesPage() {
  return (
    <Suspense>
      <NotesHub />
    </Suspense>
  );
}

function NotesHub() {
  const { ready, me, partner, notMember, toast, colorOf, nameOf } = useLemon();
  const router = useRouter();
  const params = useSearchParams();
  const offline = useOffline();

  const rawTab = params.get("tab");
  const tab: NotesTab =
    rawTab === "stickies" || rawTab === "highlights" || rawTab === "words" ? rawTab : "notebook";

  const [loading, setLoading] = useState(true);
  const [books, setBooks] = useState<Book[]>([]);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [notebook, setNotebook] = useState<NotebookNote[]>([]);
  const [stickies, setStickies] = useState<StickyNote[]>([]);
  const [highlights, setHighlights] = useState<UnifiedHighlight[]>([]);
  const [vocabWords, setVocabWords] = useState<VocabWord[]>([]);

  const [query, setQuery] = useState("");
  const [stickyColorFilter, setStickyColorFilter] = useState<StickyColor | "all">("all");
  const [hlColorFilter, setHlColorFilter] = useState<string>("all");
  const [hlReaderFilter, setHlReaderFilter] = useState<"all" | "mine" | "partner">("all");
  const [vocabStatusFilter, setVocabStatusFilter] = useState<VocabStatus | "all">("all");
  const [lookupInput, setLookupInput] = useState("");
  const [dictTarget, setDictTarget] = useState<DictionaryTarget | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);

  // Editors
  const [editingNote, setEditingNote] = useState<NotebookNote | null>(null);
  const [creatingNote, setCreatingNote] = useState(false);
  const [editingSticky, setEditingSticky] = useState<StickyNote | null>(null);
  const [creatingSticky, setCreatingSticky] = useState(false);

  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    (async () => {
      const [nb, st, vw, bRes, pRes, aRes] = await Promise.all([
        loadNotebookNotes(),
        loadStickyNotes(),
        loadVocabWords(),
        supabase.from("books").select("*").order("created_at", { ascending: false }),
        supabase.from("papers").select("id,kind,title,source,byline,source_url,file_path,page_count,added_by,created_at").order("created_at", { ascending: false }),
        supabase.from("annotations").select("*").order("created_at", { ascending: false }).limit(250),
      ]);
      if (cancelled) return;
      setNotebook(nb);
      setStickies(st);
      setVocabWords(vw);
      setBooks((bRes.data ?? []) as Book[]);
      setPapers((pRes.data ?? []) as Paper[]);
      setHighlights(enrichAnnotations((aRes.data ?? []) as UnifiedHighlight[]));
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [me]);

  const bookById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const paperById = useMemo(() => new Map(papers.map((p) => [p.id, p])), [papers]);

  const q = query.trim().toLowerCase();

  const sortedNotebook = useMemo(() => {
    const filtered = notebook.filter(
      (n) =>
        !q ||
        n.title.toLowerCase().includes(q) ||
        n.body.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q)),
    );
    return [...filtered].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at.localeCompare(a.updated_at));
  }, [notebook, q]);

  const sortedStickies = useMemo(() => {
    const filtered = stickies.filter((s) => {
      if (stickyColorFilter !== "all" && s.color !== stickyColorFilter) return false;
      if (!q) return true;
      const srcTitle = s.book_id ? bookById.get(s.book_id)?.title : s.paper_id ? paperById.get(s.paper_id)?.title : "";
      return s.body.toLowerCase().includes(q) || (srcTitle ?? "").toLowerCase().includes(q);
    });
    return [...filtered].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at.localeCompare(a.updated_at));
  }, [stickies, stickyColorFilter, q, bookById, paperById]);

  const filteredHighlights = useMemo(() => {
    return highlights.filter((h) => {
      if (hlReaderFilter === "mine" && h.reader_id !== me?.id) return false;
      if (hlReaderFilter === "partner" && h.reader_id === me?.id) return false;
      if (hlColorFilter !== "all") {
        const resolved = resolveHighlightColor(h.color, colorOf(h.reader_id));
        if (resolved.toLowerCase() !== hlColorFilter.toLowerCase()) return false;
      }
      if (!q) return true;
      const srcTitle = h.book_id ? bookById.get(h.book_id)?.title : h.paper_id ? paperById.get(h.paper_id)?.title : "";
      return (
        h.quote.toLowerCase().includes(q) ||
        (h.note ?? "").toLowerCase().includes(q) ||
        (h.tags ?? []).some((t) => t.toLowerCase().includes(q)) ||
        (srcTitle ?? "").toLowerCase().includes(q)
      );
    });
  }, [highlights, hlReaderFilter, hlColorFilter, q, me?.id, colorOf, bookById, paperById]);

  const filteredVocab = useMemo(() => {
    return vocabWords.filter((w) => {
      if (vocabStatusFilter !== "all" && w.status !== vocabStatusFilter) return false;
      if (!q) return true;
      const srcTitle = w.book_id ? bookById.get(w.book_id)?.title : w.paper_id ? paperById.get(w.paper_id)?.title : "";
      return (
        w.word.toLowerCase().includes(q) ||
        w.definition.toLowerCase().includes(q) ||
        (w.context ?? "").toLowerCase().includes(q) ||
        (w.note ?? "").toLowerCase().includes(q) ||
        (srcTitle ?? "").toLowerCase().includes(q)
      );
    });
  }, [vocabWords, vocabStatusFilter, q, bookById, paperById]);

  if (!ready || !me) return notMember ? <NotMember /> : <Splash />;

  const dark = typeof document !== "undefined" && isDark();

  const chooseTab = (next: NotesTab) => {
    if (next === tab) return;
    haptic("tick");
    router.replace(next === "notebook" ? "/notes" : `/notes?tab=${next}`, { scroll: false });
  };

  const sourceInfo = (bookId: string | null, paperId: string | null, cfi?: string | null, page?: number | null, noteId?: string | null) => {
    if (bookId) {
      const b = bookById.get(bookId);
      const label = b ? b.title : "Book";
      const href = cfi ? `/read?b=${bookId}&at=${encodeURIComponent(cfi)}` : `/read?b=${bookId}`;
      return { label, href };
    }
    if (paperId) {
      const p = paperById.get(paperId);
      const label = p ? `${p.title}${page ? ` · p. ${page}` : ""}` : "Journal";
      const href = noteId ? `/paper?p=${paperId}&note=${noteId}` : `/paper?p=${paperId}`;
      return { label, href };
    }
    return { label: null, href: null };
  };

  const exportHighlightsMarkdown = () => {
    const md = formatNotesAsMarkdown({
      title: "Lemon Reading Highlights",
      subtitle: `${filteredHighlights.length} highlight${filteredHighlights.length === 1 ? "" : "s"}`,
      highlights: filteredHighlights.map((h) => {
        const src = sourceInfo(h.book_id, h.paper_id, h.cfi, h.page);
        return {
          quote: h.quote,
          note: h.note,
          emoji: h.emoji,
          tags: h.tags,
          where: [src.label, h.chapter ?? (h.page ? `p. ${h.page}` : pct(h.fraction))].filter(Boolean).join(" · "),
          author: nameOf(h.reader_id),
          doodle: h.doodle,
        };
      }),
    });
    navigator.clipboard?.writeText(md);
    haptic("success");
    toast("Copied highlights as Markdown");
  };

  return (
    <main className="mx-auto min-h-dvh max-w-2xl overflow-x-clip px-5 pt-[calc(env(safe-area-inset-top)+20px)] pb-[calc(env(safe-area-inset-bottom)+104px)]">
      {offline && (
        <p className="mb-3 flex items-center justify-center gap-1.5 text-xs font-medium text-muted" role="status">
          <CloudOffIcon className="size-3.5" /> Offline
        </p>
      )}

      {/* Header + Quick Capture */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold tracking-tight">Notes</h1>
          <p className="text-xs text-muted">Notebook, stickies, highlights & words</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              haptic("tap");
              setEditingSticky(null);
              setCreatingSticky(true);
            }}
            className="flex h-9 items-center gap-1.5 rounded-full bg-lemon/30 px-3.5 text-xs font-semibold text-ink transition-transform duration-150 active:scale-95 dark:bg-lemon/20"
          >
            <StickyNoteIcon className="size-3.5" /> Sticky
          </button>
          <button
            type="button"
            onClick={() => {
              haptic("tap");
              setEditingNote(null);
              setCreatingNote(true);
            }}
            className="flex h-9 items-center gap-1 rounded-full bg-lemon px-3.5 text-xs font-semibold text-on-lemon transition-[transform,filter] duration-150 hover:brightness-[0.97] active:scale-95"
          >
            <PlusIcon className="size-4" strokeWidth={2.4} /> Note
          </button>
        </div>
      </div>

      {/* Search bar */}
      <div className="relative mt-4">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search notes, stickies, quotes, tags…"
          className="w-full rounded-full border border-ink/10 bg-paper py-2.5 pr-4 pl-10 text-sm outline-none focus:border-lemon-deep"
        />
      </div>

      {/* Segmented tabs */}
      <MotionConfig reducedMotion="user">
        <LayoutGroup id="notes-tabs">
          <div role="tablist" aria-label="Notetaking views" className="mt-4 grid grid-cols-4 rounded-full bg-ink/5 p-1 text-sm font-semibold">
            {(
              [
                ["notebook", "Notebook"],
                ["stickies", `Stickies${stickies.length ? ` · ${stickies.length}` : ""}`],
                ["highlights", `Highlights${highlights.length ? ` · ${highlights.length}` : ""}`],
                ["words", `Words${vocabWords.length ? ` · ${vocabWords.length}` : ""}`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => chooseTab(id)}
                className={`relative truncate rounded-full px-2 py-2 text-xs transition-colors duration-150 sm:text-sm ${
                  tab === id ? "text-ink" : "text-muted"
                }`}
              >
                {tab === id && (
                  <motion.span
                    layoutId="notes-tab"
                    transition={{ type: "spring", stiffness: 520, damping: 42 }}
                    className="absolute inset-0 rounded-full bg-paper ring-1 ring-ink/5"
                  />
                )}
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
        </LayoutGroup>
      </MotionConfig>

      {loading ? (
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-36 animate-pulse rounded-3xl bg-ink/5" />
          ))}
        </div>
      ) : tab === "notebook" ? (
        <section className="mt-5">
          {sortedNotebook.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-ink/12 px-6 py-12 text-center">
              <BookOpenIcon className="mx-auto size-7 text-muted" />
              <p className="mt-2 font-serif text-lg font-semibold">Your shared notebook</p>
              <p className="mt-1 text-sm text-muted">
                Capture book reflections, checklists, and freehand sketches in one calm place.
              </p>
              <button
                type="button"
                onClick={() => {
                  haptic("tap");
                  setEditingNote(null);
                  setCreatingNote(true);
                }}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-lemon px-5 py-2.5 text-sm font-semibold text-on-lemon active:scale-95"
              >
                <PlusIcon className="size-4" /> Write first note
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {sortedNotebook.map((n) => {
                const pal = resolveStickyPalette(n.color);
                const isMine = n.reader_id === me.id;
                const src = sourceInfo(n.book_id, n.paper_id);
                return (
                  <div
                    key={n.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      haptic("tick");
                      setCreatingNote(false);
                      setEditingNote(n);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setCreatingNote(false);
                        setEditingNote(n);
                      }
                    }}
                    className="cursor-pointer rounded-3xl p-4 text-left transition-transform duration-150 ease-out active:scale-[0.99]"
                    style={{
                      background: dark ? pal.darkBg : pal.bg,
                      border: `1px solid ${dark ? pal.darkBorder : pal.border}`,
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs text-muted">
                          <BotHead color={colorOf(n.reader_id)} size={18} mood={isMine ? "idle" : "happy"} />
                          <span className="truncate">
                            {isMine ? "You" : nameOf(n.reader_id)} · {timeAgo(n.updated_at)}
                          </span>
                          {src.label && (
                            <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-ink/6 px-2 py-0.5 text-[11px] font-medium text-ink/75">
                              <BookOpenIcon className="size-3 shrink-0" />
                              <span className="truncate">{src.label}</span>
                            </span>
                          )}
                        </div>
                        {n.title && (
                          <h2 className="mt-1.5 font-serif text-lg font-semibold leading-snug break-words [overflow-wrap:anywhere]">
                            {n.title}
                          </h2>
                        )}
                      </div>
                      {isMine && (
                        <button
                          type="button"
                          aria-label={n.pinned ? "Unpin note" : "Pin note"}
                          onClick={async (e) => {
                            e.stopPropagation();
                            haptic("tick");
                            const updated = await updateNotebookNote(n.id, { pinned: !n.pinned });
                            if (updated) setNotebook((all) => all.map((x) => (x.id === updated.id ? updated : x)));
                          }}
                          className={`grid size-8 shrink-0 place-items-center rounded-full ${
                            n.pinned ? "text-lemon-deep" : "opacity-35 hover:opacity-80"
                          }`}
                        >
                          <PinIcon className="size-4" fill={n.pinned ? "currentColor" : "none"} />
                        </button>
                      )}
                    </div>

                    {n.body.trim() && (
                      <div className="mt-2 line-clamp-5">
                        <StickyBody
                          body={n.body}
                          compact
                          canToggle={isMine}
                          onToggleLine={async (idx) => {
                            const nextBody = toggleChecklistLine(n.body, idx);
                            const updated = await updateNotebookNote(n.id, { body: nextBody });
                            if (updated) setNotebook((all) => all.map((x) => (x.id === updated.id ? updated : x)));
                          }}
                        />
                      </div>
                    )}

                    {n.doodle && n.doodle.length > 0 && (
                      <div className="mt-3 h-28 overflow-hidden rounded-2xl border border-current/10 bg-white/50 dark:bg-black/20">
                        <DoodleSvg strokes={n.doodle} aspect={0.4} dark={dark} />
                      </div>
                    )}

                    {n.tags.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1">
                        {n.tags.map((t) => (
                          <span key={t} className="rounded-full bg-lemon/30 px-2.5 py-0.5 text-[11px] font-medium">
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : tab === "stickies" ? (
        <section className="mt-5">
          {/* Color filter strip */}
          <div className="mb-4 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setStickyColorFilter("all")}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                stickyColorFilter === "all" ? "bg-lemon text-on-lemon" : "bg-ink/5 text-muted"
              }`}
            >
              All
            </button>
            {STICKY_COLORS.map((c) => {
              const p = STICKY_PALETTES[c];
              const active = stickyColorFilter === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setStickyColorFilter(active ? "all" : c)}
                  className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-transform active:scale-95"
                  style={{
                    background: dark ? p.darkBg : p.bg,
                    border: `1.5px solid ${active ? "#E0AD00" : dark ? p.darkBorder : p.border}`,
                  }}
                >
                  <span className="size-2.5 rounded-full" style={{ background: p.swatch }} />
                  {p.label}
                </button>
              );
            })}
          </div>

          {sortedStickies.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-ink/12 px-6 py-12 text-center">
              <StickyNoteIcon className="mx-auto size-7 text-muted" />
              <p className="mt-2 font-serif text-lg font-semibold">Your sticky wall</p>
              <p className="mt-1 text-sm text-muted">
                Stick quick notes here, or drop sticky notes right onto pages while reading books & papers.
              </p>
              <button
                type="button"
                onClick={() => {
                  haptic("tap");
                  setEditingSticky(null);
                  setCreatingSticky(true);
                }}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-lemon px-5 py-2.5 text-sm font-semibold text-on-lemon active:scale-95"
              >
                <StickyNoteIcon className="size-4" /> New sticky note
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              {sortedStickies.map((s) => {
                const src = sourceInfo(s.book_id, s.paper_id, s.cfi, s.page);
                return (
                  <StickyNoteCard
                    key={s.id}
                    sticky={s}
                    isMine={s.reader_id === me.id}
                    authorName={nameOf(s.reader_id)}
                    authorColor={colorOf(s.reader_id)}
                    sourceLabel={src.label}
                    sourceHref={src.href}
                    dark={dark}
                    onOpen={() => {
                      setCreatingSticky(false);
                      setEditingSticky(s);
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
                );
              })}
            </div>
          )}
        </section>
      ) : tab === "highlights" ? (
        <section className="mt-5">
          {/* Readwise-style filter bar + Export Markdown */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", "Both"],
                  ["mine", "You"],
                  ["partner", partner?.name ?? "Partner"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setHlReaderFilter(k)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                    hlReaderFilter === k ? "bg-lemon text-on-lemon" : "bg-ink/5 text-muted"
                  }`}
                >
                  {label}
                </button>
              ))}
              <div className="ml-1 flex items-center gap-1">
                {HIGHLIGHT_SWATCHES.map((s) => {
                  const active = hlColorFilter === s.hex;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      aria-label={`Filter by ${s.label}`}
                      onClick={() => setHlColorFilter(active ? "all" : s.hex)}
                      className="size-5 rounded-full transition-transform active:scale-90"
                      style={{
                        background: s.hex,
                        boxShadow: active ? "0 0 0 2px var(--cream), 0 0 0 4px #E0AD00" : "inset 0 0 0 1px rgba(127,127,127,0.3)",
                      }}
                    />
                  );
                })}
              </div>
            </div>

            {filteredHighlights.length > 0 && (
              <button
                type="button"
                onClick={exportHighlightsMarkdown}
                className="flex items-center gap-1 rounded-full bg-ink/8 px-3 py-1.5 text-xs font-semibold transition-transform active:scale-95"
              >
                <CopyIcon className="size-3.5" /> Markdown
              </button>
            )}
          </div>

          {filteredHighlights.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-ink/12 px-6 py-12 text-center">
              <QuoteIcon className="mx-auto size-7 text-muted" />
              <p className="mt-2 font-serif text-lg font-semibold">No highlights match yet</p>
              <p className="mt-1 text-sm text-muted">
                Select passages in any book, PDF, or saved article to collect them here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredHighlights.map((h) => {
                const swatch = resolveHighlightColor(h.color, colorOf(h.reader_id));
                const src = sourceInfo(h.book_id, h.paper_id, h.cfi, h.page, h.id);
                return (
                  <article
                    key={h.id}
                    className="rounded-3xl border border-ink/8 bg-paper p-4"
                  >
                    <div className="flex items-center gap-2 text-xs text-muted">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: swatch }} />
                      <BotHead color={colorOf(h.reader_id)} size={18} />
                      <span className="min-w-0 flex-1 truncate">
                        {h.reader_id === me.id ? "You" : nameOf(h.reader_id)} · {timeAgo(h.created_at)}
                      </span>
                      {h.emoji && <span className="text-base">{h.emoji}</span>}
                    </div>

                    <p
                      className="mt-2 border-l-3 pl-3 font-serif text-[15.5px] leading-relaxed italic break-words [overflow-wrap:anywhere]"
                      style={{ borderColor: swatch }}
                    >
                      “{h.quote}”
                    </p>

                    {h.note && (
                      <p className="mt-2 text-sm leading-relaxed break-words [overflow-wrap:anywhere]">{h.note}</p>
                    )}

                    {h.doodle && h.doodle.length > 0 && (
                      <div className="mt-2.5 h-24 overflow-hidden rounded-2xl border border-ink/10 bg-cream/60">
                        <DoodleSvg strokes={h.doodle} aspect={0.38} dark={dark} />
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1">
                        {(h.tags ?? []).map((t) => (
                          <span key={t} className="rounded-full bg-lemon/30 px-2 py-0.5 text-[10.5px] font-medium">
                            #{t}
                          </span>
                        ))}
                      </div>
                      {src.label && src.href && (
                        <Link
                          href={src.href}
                          className="inline-flex max-w-full items-center gap-1 rounded-full bg-ink/5 px-2.5 py-1 text-[11px] font-medium text-muted hover:text-ink"
                        >
                          <span className="truncate">{src.label}</span>
                          <ArrowUpRightIcon className="size-3 shrink-0" />
                        </Link>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section className="mt-5">
          {/* Quick dictionary lookup form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = normalizeWord(lookupInput);
              if (!clean) return;
              haptic("tap");
              setDictTarget({ word: clean });
              setLookupInput("");
            }}
            className="mb-4 flex items-center gap-2"
          >
            <div className="relative min-w-0 flex-1">
              <BookAIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" />
              <input
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                placeholder="Look up a word to learn…"
                className="w-full rounded-full border border-ink/10 bg-paper py-2 pr-4 pl-10 text-sm outline-none focus:border-lemon-deep"
              />
            </div>
            <button
              type="submit"
              disabled={!lookupInput.trim()}
              className="h-9 shrink-0 rounded-full bg-lemon px-4 text-xs font-semibold text-on-lemon active:scale-95 disabled:opacity-45"
            >
              Define
            </button>
          </form>

          {/* Status filters + Markdown export */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "learning", "familiar", "mastered"] as const).map((st) => {
                const active = vocabStatusFilter === st;
                const meta = st === "all" ? null : VOCAB_STATUS_META[st];
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      haptic("tick");
                      setVocabStatusFilter(st);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                      active ? "bg-lemon text-on-lemon" : "bg-ink/5 text-muted hover:text-ink"
                    }`}
                  >
                    {meta && <span className="size-1.5 rounded-full" style={{ background: meta.dot }} />}
                    {meta ? meta.label : "All"}
                  </button>
                );
              })}
            </div>
            {filteredVocab.length > 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    haptic("tap");
                    setReviewOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-lemon px-3 py-1 text-xs font-semibold text-on-lemon active:scale-95"
                >
                  <SparklesIcon className="size-3.5" /> Review
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(formatVocabAsMarkdown(filteredVocab));
                    haptic("success");
                    toast("Copied learned words as Markdown");
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-ink/5 px-3 py-1 text-xs font-semibold text-muted hover:text-ink active:scale-95"
                >
                  <CopyIcon className="size-3.5" /> Export
                </button>
              </div>
            )}
          </div>

          {filteredVocab.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-ink/12 px-6 py-12 text-center">
              <BookAIcon className="mx-auto size-7 text-muted" />
              <p className="mt-2 font-serif text-lg font-semibold">Your wordbook is empty</p>
              <p className="mt-1 text-sm text-muted">
                Tap or highlight any word while reading to look up its meaning and stash it here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredVocab.map((w) => {
                const meta = VOCAB_STATUS_META[w.status];
                const src = sourceInfo(w.book_id, w.paper_id, w.cfi, w.page);
                const isMine = w.reader_id === me.id;
                return (
                  <article
                    key={w.id}
                    className="rounded-3xl border border-ink/10 bg-paper p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              haptic("tick");
                              setDictTarget({
                                word: w.word,
                                context: w.context,
                                bookId: w.book_id,
                                paperId: w.paper_id,
                                cfi: w.cfi,
                                page: w.page,
                              });
                            }}
                            className="font-serif text-lg font-semibold leading-snug hover:underline underline-offset-4 break-words [overflow-wrap:anywhere]"
                          >
                            {w.word}
                          </button>
                          {w.phonetic && (
                            <span className="font-mono text-xs text-muted">{w.phonetic}</span>
                          )}
                          {w.part_of_speech && (
                            <span className="rounded-full bg-lemon/25 px-2 py-0.5 text-[10.5px] font-semibold lowercase">
                              {w.part_of_speech}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            haptic("tick");
                            pronounceWord(w.word, w.audio_url);
                          }}
                          aria-label={`Pronounce ${w.word}`}
                          className="grid size-8 place-items-center rounded-full bg-ink/5 hover:bg-ink/10 active:scale-90"
                        >
                          <Volume2Icon className="size-4" />
                        </button>
                        {isMine ? (
                          <button
                            type="button"
                            onClick={async () => {
                              haptic("tick");
                              const next = cycleVocabStatus(w.status);
                              const updated = await updateVocabWord(w.id, { status: next });
                              setVocabWords((all) => all.map((x) => (x.id === updated.id ? updated : x)));
                            }}
                            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-transform active:scale-95"
                            style={{
                              background: meta.badgeBg,
                              color: dark ? "#f5e9c8" : meta.badgeText,
                            }}
                            title="Tap to cycle mastery"
                          >
                            <span className="size-1.5 rounded-full" style={{ background: meta.dot }} />
                            {meta.label}
                          </button>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold"
                            style={{
                              background: meta.badgeBg,
                              color: dark ? "#f5e9c8" : meta.badgeText,
                            }}
                          >
                            <span className="size-1.5 rounded-full" style={{ background: meta.dot }} />
                            {meta.label}
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="mt-2 text-sm leading-relaxed break-words [overflow-wrap:anywhere]">{w.definition}</p>

                    {w.example && (
                      <p className="mt-1 font-serif text-[13.5px] italic text-muted">“{w.example}”</p>
                    )}

                    {w.context && (
                      <p className="mt-2 border-l-2 border-lemon-deep/60 pl-2.5 font-serif text-xs italic text-muted break-words [overflow-wrap:anywhere]">
                        “{w.context}”
                      </p>
                    )}

                    {w.note && (
                      <p className="mt-2 rounded-xl bg-ink/[0.04] px-2.5 py-1.5 text-xs text-ink/85">
                        {w.note}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                      <span className="flex items-center gap-1.5">
                        <BotHead color={colorOf(w.reader_id)} size={18} />
                        {isMine ? "You" : nameOf(w.reader_id)} · {timeAgo(w.created_at)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {src.label && src.href && (
                          <Link
                            href={src.href}
                            className="inline-flex max-w-[180px] items-center gap-1 rounded-full bg-ink/5 px-2.5 py-1 text-[11px] font-medium text-muted hover:text-ink"
                          >
                            <span className="truncate">{src.label}</span>
                            <ArrowUpRightIcon className="size-3 shrink-0" />
                          </Link>
                        )}
                        {isMine && (
                          <ConfirmButton
                            confirmLabel="Remove?"
                            onConfirm={async () => {
                              setVocabWords((all) => all.filter((x) => x.id !== w.id));
                              await deleteVocabWord(w.id);
                              toast("Removed word");
                            }}
                            className="rounded-full px-2.5 py-1 text-[11px] font-medium text-muted hover:bg-red-500/10 hover:text-red-500"
                          >
                            Delete
                          </ConfirmButton>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Dictionary lookup sheet */}
      <DictionarySheet
        target={dictTarget}
        readerId={me.id}
        tone={dark ? "dark" : "light"}
        onClose={() => setDictTarget(null)}
        onStashed={(saved) => {
          setVocabWords((all) => [saved, ...all.filter((x) => x.id !== saved.id)]);
        }}
        onRemoved={(removedId) => {
          setVocabWords((all) => all.filter((x) => x.id !== removedId));
        }}
        onToast={toast}
      />

      {/* Vocab flashcard review deck */}
      <VocabReviewSheet
        open={reviewOpen}
        words={filteredVocab}
        meId={me.id}
        bookTitleOf={(w) =>
          w.book_id
            ? (bookById.get(w.book_id)?.title ?? null)
            : w.paper_id
              ? (paperById.get(w.paper_id)?.title ?? null)
              : null
        }
        dark={dark}
        onStatusChange={async (w, next) => {
          const updated = await updateVocabWord(w.id, { status: next });
          setVocabWords((all) => all.map((x) => (x.id === updated.id ? updated : x)));
        }}
        onClose={() => setReviewOpen(false)}
      />

      {/* Rich Notebook Note Editor Sheet */}
      <NotebookEditorSheet
        open={creatingNote || !!editingNote}
        note={editingNote}
        readOnly={!!editingNote && editingNote.reader_id !== me.id}
        authorName={editingNote ? nameOf(editingNote.reader_id) : undefined}
        books={books}
        papers={papers}
        dark={dark}
        onClose={() => {
          setCreatingNote(false);
          setEditingNote(null);
        }}
        onSave={async (data) => {
          if (editingNote) {
            const updated = await updateNotebookNote(editingNote.id, data);
            if (updated) setNotebook((all) => all.map((x) => (x.id === updated.id ? updated : x)));
            setEditingNote(null);
            toast("Note saved");
          } else {
            const created = await createNotebookNote({ reader_id: me.id, ...data });
            setNotebook((all) => [created, ...all.filter((x) => x.id !== created.id)]);
            setCreatingNote(false);
            toast("Note created");
          }
        }}
        onDelete={
          editingNote
            ? async () => {
                const targetId = editingNote.id;
                setEditingNote(null);
                setNotebook((all) => all.filter((x) => x.id !== targetId));
                await deleteNotebookNote(targetId);
                toast("Note deleted");
              }
            : undefined
        }
      />

      {/* Sticky Note Editor Sheet */}
      <StickyNoteEditor
        open={creatingSticky || !!editingSticky}
        sticky={editingSticky}
        readOnly={!!editingSticky && editingSticky.reader_id !== me.id}
        authorName={editingSticky ? nameOf(editingSticky.reader_id) : undefined}
        authorColor={editingSticky ? colorOf(editingSticky.reader_id) : undefined}
        tone={dark ? "dark" : "light"}
        onClose={() => {
          setCreatingSticky(false);
          setEditingSticky(null);
        }}
        onSave={async (data) => {
          if (editingSticky) {
            const updated = await updateStickyNote(editingSticky.id, data);
            if (updated) setStickies((all) => all.map((x) => (x.id === updated.id ? updated : x)));
            setEditingSticky(null);
            toast("Sticky saved");
          } else {
            const created = await createStickyNote({ reader_id: me.id, ...data });
            setStickies((all) => [created, ...all.filter((x) => x.id !== created.id)]);
            setCreatingSticky(false);
            toast("Sticky pinned to wall");
          }
        }}
        onDelete={
          editingSticky
            ? async () => {
                const targetId = editingSticky.id;
                setEditingSticky(null);
                setStickies((all) => all.filter((x) => x.id !== targetId));
                await deleteStickyNote(targetId);
                toast("Sticky removed");
              }
            : undefined
        }
      />

      <AppNav active="notes" />
    </main>
  );
}

/** Rich Notebook editor inspired by Apple Notes, Bear, and GoodNotes (Write + Doodle + Formatting + Book link). */
function NotebookEditorSheet({
  open,
  note,
  readOnly,
  authorName,
  books,
  papers,
  dark,
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean;
  note: NotebookNote | null;
  readOnly: boolean;
  authorName?: string;
  books: Book[];
  papers: Paper[];
  dark: boolean;
  onClose: () => void;
  onSave: (data: {
    title: string;
    body: string;
    color: StickyColor;
    tags: string[];
    doodle: InkStroke[] | null;
    pinned: boolean;
    book_id: string | null;
    paper_id: string | null;
  }) => void;
  onDelete?: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} tone={dark ? "dark" : "light"} title={readOnly ? `Note from ${authorName ?? "Partner"}` : note ? "Edit note" : "New note"}>
      {open && (
        <NotebookEditorBody
          key={note ? `${note.id}:${note.updated_at}` : "new-notebook-note"}
          note={note}
          readOnly={readOnly}
          books={books}
          papers={papers}
          dark={dark}
          onSave={onSave}
          onDelete={onDelete}
        />
      )}
    </Sheet>
  );
}

function NotebookEditorBody({
  note,
  readOnly,
  books,
  papers,
  dark,
  onSave,
  onDelete,
}: {
  note: NotebookNote | null;
  readOnly: boolean;
  books: Book[];
  papers: Paper[];
  dark: boolean;
  onSave: (data: {
    title: string;
    body: string;
    color: StickyColor;
    tags: string[];
    doodle: InkStroke[] | null;
    pinned: boolean;
    book_id: string | null;
    paper_id: string | null;
  }) => void;
  onDelete?: () => void;
}) {
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  const [color, setColor] = useState<StickyColor>(note?.color ?? "paper");
  const [tags, setTags] = useState<string[]>(note?.tags ?? []);
  const [doodle, setDoodle] = useState<InkStroke[]>(note?.doodle ?? []);
  const [pinned, setPinned] = useState(note?.pinned ?? false);
  const [sourceVal, setSourceVal] = useState<string>(
    note?.book_id ? `book:${note.book_id}` : note?.paper_id ? `paper:${note.paper_id}` : "",
  );
  const [mode, setMode] = useState<"write" | "doodle">(
    note && !note.body.trim() && (note.doodle?.length ?? 0) > 0 ? "doodle" : "write",
  );

  const pal = resolveStickyPalette(color);

  const appendPrefix = (prefix: string) => {
    haptic("tick");
    setBody((cur) => (cur.trim() ? `${cur}\n${prefix}` : prefix));
  };

  if (readOnly && note) {
    return (
      <div
        className="rounded-2xl p-4"
        style={{
          background: dark ? pal.darkBg : pal.bg,
          border: `1px solid ${dark ? pal.darkBorder : pal.border}`,
        }}
      >
        {note.title && <h3 className="font-serif text-xl font-semibold">{note.title}</h3>}
        {note.body.trim() && (
          <div className="mt-2">
            <StickyBody body={note.body} />
          </div>
        )}
        {note.doodle && note.doodle.length > 0 && (
          <div className="mt-3 h-44 overflow-hidden rounded-xl border border-current/10 bg-white/50 dark:bg-black/20">
            <DoodleSvg strokes={note.doodle} aspect={0.5} dark={dark} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* Paper tint + Write/Doodle toggle */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {STICKY_COLORS.map((c) => {
            const p = STICKY_PALETTES[c];
            return (
              <button
                key={c}
                type="button"
                aria-label={p.label}
                onClick={() => {
                  haptic("tick");
                  setColor(c);
                }}
                className="size-6 rounded-full transition-transform active:scale-90"
                style={{
                  background: dark ? p.darkBg : p.bg,
                  border: `1.5px solid ${color === c ? "#E0AD00" : p.swatch}`,
                }}
              />
            );
          })}
        </div>

        <div className="flex items-center rounded-full p-0.5 text-xs font-semibold" style={{ background: "rgba(127,127,127,0.12)" }}>
          <button
            type="button"
            onClick={() => setMode("write")}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${mode === "write" ? "bg-lemon text-on-lemon" : "opacity-65"}`}
          >
            <TypeIcon className="size-3.5" /> Write
          </button>
          <button
            type="button"
            onClick={() => setMode("doodle")}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${mode === "doodle" ? "bg-lemon text-on-lemon" : "opacity-65"}`}
          >
            <PenToolIcon className="size-3.5" /> Sketch{doodle.length ? ` · ${doodle.length}` : ""}
          </button>
        </div>
      </div>

      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Title…"
        className="w-full rounded-2xl border border-current/12 bg-transparent px-3.5 py-2.5 font-serif text-lg font-semibold outline-none focus:border-lemon-deep"
      />

      {mode === "write" ? (
        <div
          className="rounded-2xl p-3"
          style={{
            background: dark ? pal.darkBg : pal.bg,
            border: `1px solid ${dark ? pal.darkBorder : pal.border}`,
          }}
        >
          {/* Quick Bear/Apple Notes formatting strip */}
          <div className="mb-2 flex items-center gap-1 border-b border-current/10 pb-2">
            <button
              type="button"
              onClick={() => appendPrefix("## ")}
              aria-label="Heading"
              title="Heading"
              className="grid size-8 place-items-center rounded-full hover:bg-ink/8 active:scale-90"
            >
              <Heading2Icon className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => appendPrefix("- [ ] ")}
              aria-label="Checklist"
              title="Checklist"
              className="grid size-8 place-items-center rounded-full hover:bg-ink/8 active:scale-90"
            >
              <CheckSquareIcon className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => appendPrefix("• ")}
              aria-label="Bullet list"
              title="Bullet list"
              className="grid size-8 place-items-center rounded-full hover:bg-ink/8 active:scale-90"
            >
              <ListIcon className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => appendPrefix("> ")}
              aria-label="Quote"
              title="Quote"
              className="grid size-8 place-items-center rounded-full hover:bg-ink/8 active:scale-90"
            >
              <QuoteIcon className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                haptic("tick");
                setPinned((p) => !p);
              }}
              className={`ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${pinned ? "bg-lemon/45 font-semibold" : "opacity-60"}`}
            >
              <PinIcon className="size-3.5" fill={pinned ? "currentColor" : "none"} /> {pinned ? "Pinned" : "Pin"}
            </button>
          </div>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={6}
            placeholder="Write thoughts, summaries, reading questions…"
            className="w-full resize-none bg-transparent font-serif text-[15.5px] leading-relaxed outline-none placeholder:opacity-45"
          />
        </div>
      ) : (
        <DoodlePad strokes={doodle} onChange={setDoodle} dark={dark} height={220} />
      )}

      {/* Optional book or paper link */}
      {(books.length > 0 || papers.length > 0) && (
        <select
          value={sourceVal}
          onChange={(e) => setSourceVal(e.target.value)}
          aria-label="Link to a book or paper"
          className="w-full rounded-2xl border border-current/12 bg-transparent px-3.5 py-2.5 text-sm outline-none focus:border-lemon-deep"
        >
          <option value="">No book or paper linked</option>
          {books.length > 0 && (
            <optgroup label="Books">
              {books.map((b) => (
                <option key={b.id} value={`book:${b.id}`}>
                  {b.title}
                </option>
              ))}
            </optgroup>
          )}
          {papers.length > 0 && (
            <optgroup label="Journals & articles">
              {papers.map((p) => (
                <option key={p.id} value={`paper:${p.id}`}>
                  {p.title}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      )}

      {/* Tags */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_TAGS.map((t) => {
          const on = tags.includes(t);
          return (
            <button
              key={t}
              type="button"
              onClick={() => {
                haptic("tick");
                setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
              }}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors active:scale-95 ${
                on ? "bg-lemon text-on-lemon" : "bg-ink/8 opacity-70"
              }`}
            >
              #{t}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2 pt-1">
        {note && onDelete && (
          <ConfirmButton
            ariaLabel="Delete note"
            confirmLabel="Delete?"
            onConfirm={onDelete}
            className="flex h-12 items-center justify-center rounded-2xl bg-red-500/10 px-4 text-sm font-semibold text-red-700 dark:text-red-300"
          >
            <Trash2Icon className="size-4" />
          </ConfirmButton>
        )}
        <button
          type="button"
          disabled={!title.trim() && !body.trim() && doodle.length === 0}
          onClick={() => {
            haptic("success");
            const book_id = sourceVal.startsWith("book:") ? sourceVal.slice(5) : null;
            const paper_id = sourceVal.startsWith("paper:") ? sourceVal.slice(6) : null;
            onSave({
              title: title.trim(),
              body: body.trim(),
              color,
              tags,
              doodle: doodle.length ? doodle : null,
              pinned,
              book_id,
              paper_id,
            });
          }}
          className="h-12 flex-1 rounded-2xl bg-lemon font-semibold text-on-lemon transition-[transform,filter,opacity] duration-150 hover:brightness-[0.97] active:scale-[0.98] disabled:opacity-45"
        >
          {note ? "Save changes" : "Save note"}
        </button>
      </div>
    </div>
  );
}
