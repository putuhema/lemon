import { supabase, BUCKET } from "./supabase";

const CACHE = "lemon-books-v1";
const PREFIX = "/__lemon_book/";
const key = (bookId: string) => `${PREFIX}${bookId}`;

let cachePromise: Promise<Cache> | null = null;
function openCache(): Promise<Cache> {
  if (!cachePromise) {
    cachePromise = caches.open(CACHE).catch((err) => {
      cachePromise = null;
      throw err;
    });
  }
  return cachePromise;
}

/** Small in-memory LRU of recently opened books so re-opening is instant without Cache API I/O. */
const memBooks = new Map<string, Blob>();
const MAX_MEM_BOOKS = 3;
function rememberBlob(bookId: string, blob: Blob) {
  if (memBooks.has(bookId)) memBooks.delete(bookId);
  else if (memBooks.size >= MAX_MEM_BOOKS) {
    const oldest = memBooks.keys().next().value;
    if (oldest !== undefined) memBooks.delete(oldest);
  }
  memBooks.set(bookId, blob);
}

/** Deduplicate concurrent downloads of the same book (e.g. background prefetch + user open). */
const inflight = new Map<string, Promise<Blob>>();

async function downloadAndCache(bookId: string, path: string): Promise<Blob> {
  const existing = inflight.get(bookId);
  if (existing) return existing;
  const p = (async () => {
    const { data, error } = await supabase.storage.from(BUCKET).download(path);
    if (error || !data) throw error ?? new Error("Could not download the book");
    rememberBlob(bookId, data);
    if (typeof window !== "undefined" && "caches" in window) {
      openCache()
        .then((c) => c.put(key(bookId), new Response(data)))
        .catch(() => {});
    }
    return data;
  })().finally(() => {
    inflight.delete(bookId);
  });
  inflight.set(bookId, p);
  return p;
}

/** The book saved on this phone, or null. Needs only the id, so it can start before the book's details arrive. */
export async function cachedBookFile(bookId: string): Promise<Blob | null> {
  const mem = memBooks.get(bookId);
  if (mem) return mem;
  if (typeof window === "undefined" || !("caches" in window)) return null;
  try {
    const hit = await (await openCache()).match(key(bookId));
    if (!hit) return null;
    const blob = await hit.blob();
    rememberBlob(bookId, blob);
    return blob;
  } catch {
    return null; // cache unavailable
  }
}

/** Load an ebook file, from the phone's cache when possible so it opens fast and offline. */
export async function loadBookFile(
  bookId: string,
  path: string,
  cached: Promise<Blob | null> = cachedBookFile(bookId),
): Promise<File> {
  const name = path.split("/").pop() ?? "book.epub";
  const hit = await cached;
  if (hit) return new File([hit], name);
  const data = await downloadAndCache(bookId, path);
  return new File([data], name);
}

export async function forgetBookFile(bookId: string) {
  memBooks.delete(bookId);
  if (typeof window === "undefined" || !("caches" in window)) return;
  try {
    await (await openCache()).delete(key(bookId));
  } catch {
    // cache unavailable
  }
}

/** Which books are saved on this phone (they open without internet). */
export async function downloadedBookIds(): Promise<Set<string>> {
  if (typeof window === "undefined" || !("caches" in window)) return new Set();
  try {
    const keys = await (await openCache()).keys();
    const ids = new Set<string>();
    for (let i = 0; i < keys.length; i++) {
      const url = keys[i].url;
      const idx = url.indexOf(PREFIX);
      if (idx !== -1) ids.add(url.slice(idx + PREFIX.length));
    }
    return ids;
  } catch {
    return new Set();
  }
}

/** Save a book on this phone in the background, if it isn't already. */
export async function ensureDownloaded(bookId: string, path: string) {
  if (typeof window === "undefined" || !("caches" in window)) return;
  try {
    const cache = await openCache();
    if (await cache.match(key(bookId))) return;
    await downloadAndCache(bookId, path).catch(() => {});
  } catch {
    // cache unavailable
  }
}
