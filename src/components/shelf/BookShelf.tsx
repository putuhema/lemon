"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { BookOpenIcon, LayersIcon } from "lucide-react";
import { useLemon } from "@/lib/lemon";
import { supabase, BUCKET } from "@/lib/supabase";
import type { Book, Progress } from "@/lib/types";
import { indexBy, indexReaderProgress } from "@/lib/collections";
import { uploadBook, deleteBook, takeSharedFile, type UploadPreview } from "@/lib/upload";
import { cachedBookFile, downloadedBookIds, ensureDownloaded, forgetBookFile } from "@/lib/bookCache";
import {
  buildShelfEntries,
  enrichBooksWithSeries,
  formatSeriesOrder,
  listExistingSeries,
  saveBookSeries,
  saveSeriesBatch,
} from "@/lib/bookSeries";
import { isOffline, useOffline } from "@/lib/offline";
import { haptic } from "@/lib/haptics";
import { Sheet } from "@/components/Sheet";
import { Bar } from "@/components/ProgressBar";
import { ContinueCard } from "@/components/ContinueCard";
import { BookSeriesSheet, CreateSeriesSheet, SeriesDetailSheet, SeriesStackCard } from "./SeriesSheets";
import { ShelfHeading } from "./ShelfHeading";

/** Your books: the one you're reading, then the whole shelf. */
export function BookShelf() {
  const { me, partner, toast, nudge } = useLemon();
  const router = useRouter();
  const params = useSearchParams();
  const [books, setBooks] = useState<Book[] | null>(null);
  const [progress, setProgress] = useState<Progress[]>([]);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [downloaded, setDownloaded] = useState<Set<string>>(new Set());
  const offline = useOffline();
  const [upload, setUpload] = useState<{ preview?: UploadPreview; progress: number } | null>(null);
  const [dupAsk, setDupAsk] = useState<{ book: Book; answer: (add: boolean) => void } | null>(null);
  const [removeAsk, setRemoveAsk] = useState<Book | null>(null);
  const [menuBook, setMenuBook] = useState<Book | null>(null);
  const [openSeriesKey, setOpenSeriesKey] = useState<string | null>(null);
  const [seriesEditBook, setSeriesEditBook] = useState<Book | null>(null);
  const [creatingSeries, setCreatingSeries] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    // Load books, progress, and local cache status in parallel
    const [b, p, ids] = await Promise.all([
      supabase.from("books").select("*").order("created_at", { ascending: false }),
      supabase.from("progress").select("*"),
      downloadedBookIds(),
    ]);
    const list = enrichBooksWithSeries((b.data ?? []) as Book[]);
    setBooks(list);
    setProgress((p.data ?? []) as Progress[]);
    setDownloaded(ids);
    const paths = list.map((x) => x.cover_path).filter(Boolean) as string[];
    // Show cached cover URLs immediately while refreshing signed URLs in the background
    const saved: Record<string, string> = JSON.parse(localStorage.getItem("lemon-covers") ?? "{}");
    setCovers(saved);
    if (paths.length && !isOffline()) {
      const { data } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 60 * 60 * 24 * 7);
      if (data?.length) {
        const updated = { ...saved };
        data.forEach((d) => d.path && d.signedUrl && (updated[d.path] = d.signedUrl));
        localStorage.setItem("lemon-covers", JSON.stringify(updated));
        setCovers(updated);
      }
    }
  }, []);

  useEffect(() => {
    if (!me) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading data from Supabase
    load();
    const ch = supabase
      .channel("library")
      .on("postgres_changes", { event: "*", schema: "public", table: "books" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "progress" }, (e) => {
        const row = (e.new ?? e.old) as Progress;
        setProgress((all) => [
          ...all.filter((x) => !(x.reader_id === row.reader_id && x.book_id === row.book_id)),
          ...(e.eventType === "DELETE" ? [] : [e.new as Progress]),
        ]);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [me, load]);

  // Warm up the full reader engine while you look at the shelf, so tapping a book opens it sooner
  useEffect(() => {
    if (!me) return;
    const warm = () => {
      import("foliate-js/view.js").catch(() => {});
      import("foliate-js/overlayer.js").catch(() => {});
      import("foliate-js/paginator.js").catch(() => {});
      import("foliate-js/epub.js").catch(() => {});
    };
    if ("requestIdleCallback" in window) {
      const handle = requestIdleCallback(warm, { timeout: 3000 });
      return () => cancelIdleCallback(handle);
    }
    const t = setTimeout(warm, 1500);
    return () => clearTimeout(t);
  }, [me]);

  const { mine: myProgressMap, theirs: partnerProgressMap } = useMemo(
    () => (me ? indexReaderProgress(progress, (p) => p.book_id, me.id, partner?.id) : { mine: new Map<string, Progress>(), theirs: new Map<string, Progress>() }),
    [progress, me, partner?.id],
  );
  const bookMap = useMemo(() => (books ? indexBy(books, (b) => b.id) : null), [books]);
  const shelfEntries = useMemo(() => (books ? buildShelfEntries(books) : []), [books]);
  const existingSeries = useMemo(() => (books ? listExistingSeries(books) : []), [books]);
  const activeSeriesGroup = useMemo(() => {
    if (!openSeriesKey) return null;
    for (const entry of shelfEntries) {
      if (entry.kind === "series" && entry.group.key === openSeriesKey) return entry.group;
    }
    return null;
  }, [shelfEntries, openSeriesKey]);

  const handleSaveBookSeries = useCallback(
    async (bookId: string, series: string | null, order: number | null) => {
      const res = await saveBookSeries(bookId, series, order);
      if (!res.ok) {
        toast("Couldn’t save series");
        return;
      }
      setBooks((cur) =>
        cur ? cur.map((b) => (b.id === bookId ? { ...b, ...res.meta } : b)) : cur,
      );
      haptic("success");
      toast(res.meta.series ? `Added to ${res.meta.series}` : "Removed from series");
    },
    [toast],
  );

  const handleUpdateSeriesBatch = useCallback(
    async (
      updates: ReadonlyArray<{ bookId: string; series: string | null; seriesOrder: number | null }>,
      toastMsg: string,
    ) => {
      const res = await saveSeriesBatch(updates);
      if (!res.ok) {
        toast("Couldn’t update series");
        return;
      }
      const patchById = new Map(
        updates.map((u) => [u.bookId, { series: u.series, series_order: u.seriesOrder }]),
      );
      setBooks((cur) =>
        cur
          ? cur.map((b) => {
              const patch = patchById.get(b.id);
              return patch ? { ...b, ...patch } : b;
            })
          : cur,
      );
      haptic("success");
      toast(toastMsg);
    },
    [toast],
  );

  // Keep the books you're reading saved on the phone, so they open without internet
  useEffect(() => {
    if (!me || !books || offline) return;
    const missing = books.filter((b) => {
      if (downloaded.has(b.id)) return false;
      const p = myProgressMap.get(b.id);
      return !!p && !p.finished_at;
    });
    if (!missing.length) return;
    (async () => {
      // Download in bounded parallel batches of 3 instead of strictly sequentially
      for (let i = 0; i < missing.length; i += 3) {
        await Promise.all(missing.slice(i, i + 3).map((b) => ensureDownloaded(b.id, b.file_path).catch(() => {})));
      }
      setDownloaded(await downloadedBookIds());
    })();
  }, [me, books, myProgressMap, downloaded, offline]);

  const addFile = useCallback(
    async (file: File) => {
      if (!me) return;
      setUpload({ progress: 0 });
      try {
        const book = await uploadBook(file, me.id, {
          onPreview: (preview) => setUpload({ preview, progress: 0 }),
          onProgress: (progress) => setUpload((u) => (u ? { ...u, progress } : u)),
          confirmDuplicate: (existing) => new Promise((answer) => setDupAsk({ book: existing, answer })),
        });
        if (book) {
          await load();
          haptic("success");
          toast("Added");
        }
      } catch (e) {
        toast((e as Error).message);
      } finally {
        setUpload((u) => {
          if (u?.preview?.cover) URL.revokeObjectURL(u.preview.cover);
          return null;
        });
      }
    },
    [me, toast, load],
  );

  // A book shared in from Android's share sheet
  useEffect(() => {
    if (!me || params.get("shared") !== "1") return;
    router.replace("/reading");
    takeSharedFile().then((f) => f && addFile(f));
  }, [me, params, router, addFile]);

  if (!me) return null;

  const prog = (bookId: string, readerId?: string) =>
    readerId === me.id ? myProgressMap.get(bookId) : readerId ? partnerProgressMap.get(bookId) : undefined;
  let continueBook: Book | undefined;
  let continueProg: Progress | undefined;
  if (bookMap) {
    for (let i = 0; i < progress.length; i++) {
      const p = progress[i];
      if (p.reader_id !== me.id || p.finished_at) continue;
      const b = bookMap.get(p.book_id);
      if (!b) continue;
      if (!continueProg || p.updated_at > continueProg.updated_at) {
        continueBook = b;
        continueProg = p;
      }
    }
  }

  return (
    <>
      {continueBook && continueProg && (
        <div className="mb-8">
          <ContinueCard
            book={continueBook}
            cover={continueBook.cover_path ? covers[continueBook.cover_path] : undefined}
            mine={continueProg}
            theirs={prog(continueBook.id, partner?.id)}
            me={me}
            partner={partner}
          />
        </div>
      )}

      <ShelfHeading
        title="Our shelf"
        count={books && books.length > 0 ? `${books.length} ${books.length === 1 ? "book" : "books"}` : undefined}
        addLabel="Add a book"
        busy={upload ? (upload.progress > 0 ? `${Math.round(upload.progress * 100)}%` : "Adding…") : undefined}
        onAdd={() => (offline ? toast("You’re offline") : fileInput.current?.click())}
      />

      {books && books.length >= 2 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              haptic("tick");
              setCreatingSeries(true);
            }}
            className="flex items-center gap-1.5 rounded-full bg-paper px-3 py-1.5 text-xs font-semibold text-ink ring-1 ring-ink/8 transition-transform duration-150 active:scale-95"
          >
            <LayersIcon className="size-3.5 text-lemon-deep" /> Group series
          </button>
          {shelfEntries
            .filter((e): e is Extract<typeof e, { kind: "series" }> => e.kind === "series")
            .map((e) => (
              <button
                key={e.group.key}
                type="button"
                onClick={() => {
                  haptic("tick");
                  setOpenSeriesKey(e.group.key);
                }}
                className="flex items-center gap-1.5 rounded-full bg-lemon/25 px-3 py-1.5 text-xs font-semibold text-ink transition-transform duration-150 active:scale-95"
              >
                <span>{e.group.name}</span>
                <span className="opacity-65 tabular-nums">{e.group.books.length}</span>
              </button>
            ))}
        </div>
      )}

      {books === null ? (
        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i}>
              <div className="aspect-[2/3] animate-pulse rounded-xl bg-ink/5" />
              <div className="mt-2.5 h-4 w-3/4 animate-pulse rounded bg-ink/5" />
              <div className="mt-1.5 h-3 w-1/2 animate-pulse rounded bg-ink/5" />
            </div>
          ))}
        </div>
      ) : books.length === 0 && !upload?.preview ? (
        <EmptyShelf onAdd={() => fileInput.current?.click()} />
      ) : (
        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3">
          {upload?.preview && <UploadingCard preview={upload.preview} progress={upload.progress} />}
          {shelfEntries.map((entry) => {
            if (entry.kind === "series") {
              return (
                <SeriesStackCard
                  key={`series-${entry.group.key}`}
                  group={entry.group}
                  covers={covers}
                  myProgressMap={myProgressMap}
                  partnerProgressMap={partnerProgressMap}
                  me={me}
                  partner={partner}
                  onOpen={() => setOpenSeriesKey(entry.group.key)}
                />
              );
            }
            const b = entry.book;
            const mine = prog(b.id, me.id);
            const theirs = prog(b.id, partner?.id);
            const bothDone = mine?.finished_at && theirs?.finished_at;
            const orderTag = formatSeriesOrder(b.series_order);
            return (
              <div
                key={b.id}
                className={`group transition-opacity ${offline && !downloaded.has(b.id) ? "opacity-40" : ""}`}
                title={offline && !downloaded.has(b.id) ? "Needs internet to open" : undefined}
              >
                <Link
                  href={`/read?b=${b.id}`}
                  onPointerEnter={() => void cachedBookFile(b.id)}
                  onFocus={() => void cachedBookFile(b.id)}
                  className="relative block active:scale-[0.98] transition-transform"
                >
                  <Cover book={b} url={b.cover_path ? covers[b.cover_path] : undefined} />
                  {b.series && (
                    <span className="absolute right-2 bottom-2 max-w-[calc(100%-16px)] truncate rounded-full bg-ink/80 px-2 py-0.5 text-[10px] font-semibold text-paper backdrop-blur-xs">
                      {b.series}
                      {orderTag ? ` ${orderTag}` : ""}
                    </span>
                  )}
                </Link>
                <div className="mt-2.5 flex items-start gap-1">
                  <Link href={`/read?b=${b.id}`} className="min-w-0 flex-1">
                    <p className="line-clamp-2 font-serif text-[15px] font-semibold leading-snug break-words [overflow-wrap:anywhere]">{b.title}</p>
                    {b.author && <p className="truncate text-xs text-muted">{b.author}</p>}
                  </Link>
                  <button
                    onClick={() => setMenuBook(b)}
                    className="-mt-1.5 -mr-2 grid size-10 shrink-0 place-items-center rounded-full text-lg leading-none text-muted active:bg-ink/5"
                    aria-label="Book options"
                  >
                    ⋯
                  </button>
                </div>
                {bothDone ? (
                  <Link href={`/book?b=${b.id}`} className="mt-2 block text-xs font-medium text-leaf">Finished together</Link>
                ) : (
                  <div className="mt-2 space-y-1">
                    <Bar color={me.color} label={me.name} value={mine?.fraction} />
                    {partner && <Bar color={partner.color} label={partner.name} value={theirs?.fraction} />}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <input
        ref={fileInput}
        type="file"
        accept=".epub,application/epub+zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) addFile(f);
        }}
      />
      <Sheet open={!!menuBook} onClose={() => setMenuBook(null)} title={menuBook?.title}>
        {menuBook && (
          <div className="space-y-2">
            <Link
              href={`/book?b=${menuBook.id}`}
              className="block w-full rounded-2xl bg-ink/5 px-4 py-3.5 text-left font-medium transition-[background-color,transform] duration-150 ease-out hover:bg-ink/8 active:scale-[0.98]"
            >
              Our book
            </Link>
            <button
              className="flex w-full items-center justify-between gap-2 rounded-2xl bg-ink/5 px-4 py-3.5 text-left font-medium transition-[background-color,transform] duration-150 ease-out hover:bg-ink/8 active:scale-[0.98]"
              onClick={() => {
                const b = menuBook;
                setMenuBook(null);
                haptic("tick");
                setSeriesEditBook(b);
              }}
            >
              <span>{menuBook.series ? "Change series" : "Add to series"}</span>
              {menuBook.series && (
                <span className="truncate text-xs text-muted">
                  {menuBook.series}
                  {formatSeriesOrder(menuBook.series_order) ? ` ${formatSeriesOrder(menuBook.series_order)}` : ""}
                </span>
              )}
            </button>
            <button
              className="w-full rounded-2xl bg-ink/5 px-4 py-3.5 text-left font-medium transition-[background-color,transform] duration-150 ease-out hover:bg-ink/8 active:scale-[0.98]"
              onClick={async () => {
                const b = menuBook;
                setMenuBook(null);
                haptic("tap");
                toast(await nudge(b.id, "read"));
              }}
            >
              Read together
            </button>
            <button
              className="w-full rounded-2xl bg-red-50 px-4 py-3.5 text-left font-medium text-red-700 transition-[background-color,transform] duration-150 ease-out hover:bg-red-100 active:scale-[0.98] dark:bg-red-500/15 dark:text-red-300 dark:hover:bg-red-500/20"
              onClick={() => {
                setRemoveAsk(menuBook);
                setMenuBook(null);
              }}
            >
              Remove
            </button>
          </div>
        )}
      </Sheet>

      <Sheet open={!!removeAsk} onClose={() => setRemoveAsk(null)} title={`Remove “${removeAsk?.title ?? ""}”?`}>
        <p className="mb-4 text-sm text-muted">For both of you, with its notes.</p>
        <div className="grid grid-cols-2 gap-2">
          <button className="rounded-2xl bg-ink/5 py-3.5 font-medium" onClick={() => setRemoveAsk(null)}>
            Keep
          </button>
          <button
            className="rounded-2xl bg-red-600 py-3.5 font-semibold text-white"
            onClick={async () => {
              const b = removeAsk!;
              setRemoveAsk(null);
              try {
                await deleteBook(b);
                forgetBookFile(b.id);
                load();
              } catch (e) {
                toast((e as Error).message);
              }
            }}
          >
            Remove
          </button>
        </div>
      </Sheet>

      <Sheet open={!!dupAsk} onClose={() => { dupAsk?.answer(false); setDupAsk(null); }} title="Already on your shelf">
        <p className="mb-4 text-sm text-muted break-words [overflow-wrap:anywhere]">“{dupAsk?.book.title}”</p>
        <div className="grid grid-cols-2 gap-2">
          <button className="rounded-2xl bg-ink/5 py-3.5 font-medium" onClick={() => { dupAsk?.answer(false); setDupAsk(null); }}>
            Cancel
          </button>
          <button
            className="rounded-2xl bg-lemon py-3.5 font-semibold text-on-lemon"
            onClick={() => {
              dupAsk?.answer(true);
              setDupAsk(null);
            }}
          >
            Add anyway
          </button>
        </div>
      </Sheet>

      <SeriesDetailSheet
        group={activeSeriesGroup}
        allBooks={books ?? []}
        covers={covers}
        myProgressMap={myProgressMap}
        partnerProgressMap={partnerProgressMap}
        me={me}
        partner={partner}
        onClose={() => setOpenSeriesKey(null)}
        onOpenBookMenu={(b) => setMenuBook(b)}
        onUpdateSeriesBatch={handleUpdateSeriesBatch}
      />

      <BookSeriesSheet
        book={seriesEditBook}
        allBooks={books ?? []}
        existingSeries={existingSeries}
        onClose={() => setSeriesEditBook(null)}
        onSave={handleSaveBookSeries}
      />

      <CreateSeriesSheet
        open={creatingSeries}
        books={books ?? []}
        covers={covers}
        existingSeries={existingSeries}
        onClose={() => setCreatingSeries(false)}
        onSave={handleUpdateSeriesBatch}
      />
    </>
  );
}

function UploadingCard({ preview, progress }: { preview: UploadPreview; progress: number }) {
  return (
    <div aria-live="polite">
      <div className="relative overflow-hidden rounded-xl">
        {preview.cover ? (
          <img src={preview.cover} alt="" width={200} height={300} className="aspect-[2/3] w-full bg-ink/5 object-cover opacity-60" />
        ) : (
          <div className="aspect-[2/3] w-full bg-gradient-to-br from-lemon/60 to-lemon-deep/60" />
        )}
        <div className="absolute inset-x-3 bottom-3 h-1.5 overflow-hidden rounded-full bg-white/70 dark:bg-black/50">
          <div
            className="h-full w-full origin-left rounded-full bg-lemon-deep transition-transform duration-200 ease-out"
            style={{ transform: `scaleX(${Math.max(0.04, Math.min(1, progress))})` }}
          />
        </div>
      </div>
      <p className="mt-2.5 line-clamp-2 font-serif text-[15px] font-semibold leading-snug">{preview.title}</p>
      <p className="text-xs text-muted">Adding · {Math.round(progress * 100)}%</p>
    </div>
  );
}

function Cover({ book, url }: { book: Book; url?: string }) {
  if (url)
    return (
      <img src={url} alt="" width={200} height={300} className="aspect-[2/3] w-full rounded-xl bg-ink/5 object-cover ring-1 ring-ink/5" />
    );
  return (
    <div className="flex aspect-[2/3] w-full flex-col justify-between overflow-hidden rounded-xl bg-gradient-to-br from-lemon to-lemon-deep p-3">
      <p className="line-clamp-4 font-serif text-base font-semibold leading-tight text-on-lemon break-words [overflow-wrap:anywhere]">{book.title}</p>
      {book.author && <p className="truncate text-xs text-on-lemon/70">{book.author}</p>}
    </div>
  );
}

function EmptyShelf({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="mt-10 rounded-3xl border-2 border-dashed border-ink/10 px-6 py-12 text-center">
      <BookOpenIcon className="mx-auto size-9 text-muted" />
      <p className="mt-3 font-serif text-lg font-semibold">No books yet</p>
      <button onClick={onAdd} className="mt-4 rounded-full bg-lemon px-5 py-2.5 font-semibold text-on-lemon transition-[transform,filter] duration-150 ease-out hover:brightness-[0.97] active:scale-95">
        Add a book
      </button>
    </div>
  );
}
