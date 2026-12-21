import { supabase } from "./supabase";
import type { Book, Progress } from "./types";

const SERIES_CACHE_KEY = "lemon-book-series-v1";

export type BookSeriesMeta = {
  series: string | null;
  series_order: number | null;
};

export type SeriesGroup = {
  key: string;
  name: string;
  books: Book[];
  /** Most recent created_at among books in the series (for shelf sorting). */
  latestAt: string;
};

export type ShelfEntry =
  | { kind: "series"; group: SeriesGroup }
  | { kind: "book"; book: Book };

/** Normalize a series name: collapse whitespace, trim, empty -> null. */
export function normalizeSeriesName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, " ").trim().slice(0, 80);
  return cleaned.length > 0 ? cleaned : null;
}

/** Case-insensitive key for grouping books into the same series. */
export function seriesKey(name: string): string {
  return name.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Sanitize a positive series number (e.g. 1, 2, 2.5); invalid -> null. */
export function normalizeSeriesOrder(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > 9999) return null;
  return Math.round(n * 100) / 100;
}

/** Format a book's order in its series (e.g. "#1", "#2.5"). */
export function formatSeriesOrder(order: number | null | undefined): string | null {
  const n = normalizeSeriesOrder(order);
  if (n === null) return null;
  return `#${Number.isInteger(n) ? n : n}`;
}

/** Extract series name + position from foliate-js EPUB metadata when present. */
export function extractEpubSeries(metadata: unknown): BookSeriesMeta {
  if (!metadata || typeof metadata !== "object") return { series: null, series_order: null };
  const m = metadata as {
    belongsTo?: {
      series?: unknown;
      collection?: unknown;
    };
  };
  const raw = m.belongsTo?.series ?? m.belongsTo?.collection;
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (!first) return { series: null, series_order: null };
  if (typeof first === "string") {
    return { series: normalizeSeriesName(first), series_order: null };
  }
  if (typeof first === "object") {
    const obj = first as { name?: string | Record<string, string>; position?: number | string };
    const nameStr =
      typeof obj.name === "string"
        ? obj.name
        : obj.name && typeof obj.name === "object"
          ? Object.values(obj.name)[0]
          : undefined;
    return {
      series: normalizeSeriesName(nameStr),
      series_order: normalizeSeriesOrder(obj.position),
    };
  }
  return { series: null, series_order: null };
}

/** Sort books inside a series: explicit series_order ascending, then oldest added first. */
export function sortSeriesBooks(books: readonly Book[]): Book[] {
  return [...books].sort((a, b) => {
    const oa = normalizeSeriesOrder(a.series_order);
    const ob = normalizeSeriesOrder(b.series_order);
    if (oa !== null && ob !== null && oa !== ob) return oa - ob;
    if (oa !== null && ob === null) return -1;
    if (oa === null && ob !== null) return 1;
    if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
}

/**
 * Group shelf books into stacked Series cards (2+ books sharing a series) and standalone books,
 * preserving newest-first shelf order based on each entry's latest book.
 */
export function buildShelfEntries(books: readonly Book[]): ShelfEntry[] {
  const bySeries = new Map<string, { name: string; books: Book[]; latestAt: string }>();
  const singles: Book[] = [];

  for (let i = 0; i < books.length; i++) {
    const b = books[i];
    const name = normalizeSeriesName(b.series);
    if (!name) {
      singles.push(b);
      continue;
    }
    const k = seriesKey(name);
    const existing = bySeries.get(k);
    if (existing) {
      existing.books.push(b);
      if (b.created_at > existing.latestAt) existing.latestAt = b.created_at;
    } else {
      bySeries.set(k, { name, books: [b], latestAt: b.created_at });
    }
  }

  const entries: Array<{ sortAt: string; entry: ShelfEntry }> = [];

  for (const b of singles) {
    entries.push({ sortAt: b.created_at, entry: { kind: "book", book: b } });
  }

  for (const [k, g] of bySeries) {
    if (g.books.length >= 2) {
      entries.push({
        sortAt: g.latestAt,
        entry: {
          kind: "series",
          group: {
            key: k,
            name: g.name,
            books: sortSeriesBooks(g.books),
            latestAt: g.latestAt,
          },
        },
      });
    } else {
      // Single-book series stays directly tappable on the shelf with its series badge
      entries.push({ sortAt: g.books[0].created_at, entry: { kind: "book", book: g.books[0] } });
    }
  }

  entries.sort((a, b) => (b.sortAt > a.sortAt ? 1 : b.sortAt < a.sortAt ? -1 : 0));
  return entries.map((e) => e.entry);
}

/** Distinct series names already on the shelf (sorted alphabetically). */
export function listExistingSeries(books: readonly Book[]): string[] {
  const seen = new Map<string, string>();
  for (let i = 0; i < books.length; i++) {
    const name = normalizeSeriesName(books[i].series);
    if (!name) continue;
    const k = seriesKey(name);
    if (!seen.has(k)) seen.set(k, name);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** Suggest the next integer book number in a series (e.g. 3 if #1 and #2 exist). */
export function nextOrderInSeries(books: readonly Book[], seriesName: string, excludeBookId?: string): number {
  const k = seriesKey(seriesName);
  let max = 0;
  let count = 0;
  for (let i = 0; i < books.length; i++) {
    const b = books[i];
    if (b.id === excludeBookId) continue;
    const name = normalizeSeriesName(b.series);
    if (!name || seriesKey(name) !== k) continue;
    count++;
    const o = normalizeSeriesOrder(b.series_order);
    if (o !== null && o > max) max = Math.floor(o);
  }
  return Math.max(max, count) + 1;
}

/** Pick the "next up" book to read in a series: first in-progress, else first unread, else first book. */
export function pickNextInSeries(
  seriesBooks: readonly Book[],
  myProgressMap: ReadonlyMap<string, Progress>,
): Book | null {
  if (seriesBooks.length === 0) return null;
  const ordered = sortSeriesBooks(seriesBooks);
  const inProgress = ordered.find((b) => {
    const p = myProgressMap.get(b.id);
    return p && !p.finished_at && p.fraction > 0;
  });
  if (inProgress) return inProgress;
  const unread = ordered.find((b) => !myProgressMap.get(b.id)?.finished_at);
  return unread ?? ordered[0];
}

/** Overall series completion stats for a reader. */
export function computeSeriesProgress(
  seriesBooks: readonly Book[],
  progressMap: ReadonlyMap<string, Progress>,
): { finished: number; total: number; fraction: number } {
  const total = seriesBooks.length;
  if (total === 0) return { finished: 0, total: 0, fraction: 0 };
  let finished = 0;
  let sum = 0;
  for (let i = 0; i < total; i++) {
    const p = progressMap.get(seriesBooks[i].id);
    if (p?.finished_at) {
      finished++;
      sum += 1;
    } else if (p) {
      sum += Math.min(1, Math.max(0, p.fraction));
    }
  }
  return { finished, total, fraction: sum / total };
}

// ---- Resilient persistence (Supabase `books` columns + localStorage fallback) ----

function readSeriesCache(): Record<string, BookSeriesMeta> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(SERIES_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, BookSeriesMeta>) : {};
  } catch {
    return {};
  }
}

function writeSeriesCache(map: Record<string, BookSeriesMeta>) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SERIES_CACHE_KEY, JSON.stringify(map));
  } catch {}
}

function saveSeriesCacheEntry(bookId: string, meta: BookSeriesMeta) {
  const map = readSeriesCache();
  if (meta.series === null && meta.series_order === null) {
    delete map[bookId];
  } else {
    map[bookId] = meta;
  }
  writeSeriesCache(map);
}

function isSchemaError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the") ||
    msg.includes("schema cache")
  );
}

/** Merge DB rows with local series fallback so grouping works even before SQL migration is applied. */
export function enrichBooksWithSeries(books: readonly Book[]): Book[] {
  const cache = readSeriesCache();
  if (Object.keys(cache).length === 0) return [...books];
  return books.map((b) => {
    const hasDbSeries = b.series !== undefined && b.series !== null;
    if (hasDbSeries) return b;
    const local = cache[b.id];
    if (!local) return b;
    return {
      ...b,
      series: local.series,
      series_order: local.series_order,
    };
  });
}

/** Save a book's series & order to Supabase (gracefully falling back to localStorage if columns aren't migrated yet). */
export async function saveBookSeries(
  bookId: string,
  rawSeries: string | null,
  rawOrder: number | string | null,
): Promise<{ ok: boolean; meta: BookSeriesMeta; localOnly?: boolean }> {
  const series = normalizeSeriesName(rawSeries);
  const series_order = series ? normalizeSeriesOrder(rawOrder) : null;
  const meta: BookSeriesMeta = { series, series_order };
  saveSeriesCacheEntry(bookId, meta);

  const { error } = await supabase
    .from("books")
    .update({ series, series_order })
    .eq("id", bookId);

  if (!error) return { ok: true, meta };
  if (isSchemaError(error)) return { ok: true, meta, localOnly: true };
  return { ok: false, meta };
}

/** Batch-save series assignments for multiple books (e.g. creating, reordering, renaming, or ungrouping a series). */
export async function saveSeriesBatch(
  updates: ReadonlyArray<{ bookId: string; series: string | null; seriesOrder: number | null }>,
): Promise<{ ok: boolean; localOnly?: boolean }> {
  const results = await Promise.all(
    updates.map((u) => saveBookSeries(u.bookId, u.series, u.seriesOrder)),
  );
  const ok = results.every((r) => r.ok);
  const localOnly = results.some((r) => r.localOnly);
  return { ok, localOnly };
}
