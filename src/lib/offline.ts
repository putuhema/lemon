"use client";

import { useSyncExternalStore } from "react";
import { supabase } from "./supabase";

// ---- Are we online? ------------------------------------------------------------

function subscribe(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/** True while the phone has no connection. */
export function useOffline() {
  return useSyncExternalStore(
    subscribe,
    () => !navigator.onLine,
    () => false,
  );
}

export const isOffline = () => typeof navigator !== "undefined" && !navigator.onLine;

// ---- Saves that wait for the connection ----------------------------------------
// Your reading position and streak pages are kept on the phone when offline,
// then sent the next time Lemon is online.

const KEY = "lemon-outbox-v1";

type ProgressRow = {
  reader_id: string;
  book_id: string;
  cfi: string;
  fraction: number;
  max_fraction: number;
  chapter: string | null;
  finished_at: string | null;
  updated_at: string;
};
type Outbox = { progress: Record<string, ProgressRow>; pages: Record<string, number> };

let cachedOutbox: Outbox | null = null;
let cachedRaw: string | null | undefined = undefined;

function read(): Outbox {
  try {
    const raw = localStorage.getItem(KEY);
    if (cachedOutbox && raw === cachedRaw) return cachedOutbox;
    const parsed = raw ? JSON.parse(raw) : {};
    const progress =
      parsed && typeof parsed.progress === "object" && parsed.progress !== null && !Array.isArray(parsed.progress)
        ? (parsed.progress as Record<string, ProgressRow>)
        : {};
    const pages =
      parsed && typeof parsed.pages === "object" && parsed.pages !== null && !Array.isArray(parsed.pages)
        ? (parsed.pages as Record<string, number>)
        : {};
    cachedRaw = raw;
    cachedOutbox = { progress, pages };
  } catch {
    cachedRaw = undefined;
    cachedOutbox = { progress: {}, pages: {} };
  }
  return cachedOutbox;
}
function write(o: Outbox) {
  cachedOutbox = o;
  try {
    const s = JSON.stringify(o);
    cachedRaw = s;
    localStorage.setItem(KEY, s);
  } catch {
    // storage unavailable or quota exceeded
  }
}

/** Save your place, or keep it for later if there's no connection. */
export async function saveProgress(row: ProgressRow) {
  const key = `${row.reader_id}:${row.book_id}`;
  if (!isOffline()) {
    const { error } = await supabase.from("progress").upsert(row);
    if (!error) {
      // Clear any stale offline entry so a later flush cannot revert newer online progress
      const o = read();
      if (o.progress[key] && o.progress[key].updated_at <= row.updated_at) {
        delete o.progress[key];
        write(o);
      }
      return;
    }
  }
  const o = read();
  const prev = o.progress[key];
  o.progress[key] = prev
    ? {
        ...row,
        max_fraction: Math.max(prev.max_fraction, row.max_fraction),
        finished_at: prev.finished_at ?? row.finished_at,
      }
    : row;
  write(o);
}

/** Count pages toward a day's streak later. */
export function queuePages(day: string, pages: number) {
  if (pages <= 0) return;
  const o = read();
  o.pages[day] = (o.pages[day] ?? 0) + pages;
  write(o);
}

let flushing = false;
/** Send everything that was saved while offline. */
export async function flushOutbox() {
  if (flushing || isOffline()) return;
  const o = read();
  const progressEntries = Object.entries(o.progress);
  const pageEntries = Object.entries(o.pages);
  if (progressEntries.length === 0 && pageEntries.length === 0) return;

  flushing = true;
  try {
    let dirty = false;
    await Promise.all([
      ...progressEntries.map(async ([key, row]) => {
        const { error } = await supabase.from("progress").upsert(row);
        if (!error) {
          // Re-read after await so concurrent offline saves are not clobbered
          const latest = read();
          if (latest.progress[key]?.updated_at === row.updated_at) {
            delete latest.progress[key];
            dirty = true;
          }
        }
      }),
      ...pageEntries.map(async ([day, pages]) => {
        const { error } = await supabase.rpc("log_reading", { p_day: day, p_pages: pages });
        if (!error) {
          // Re-read after await and subtract only the flushed delta
          const latest = read();
          const remaining = (latest.pages[day] ?? 0) - pages;
          if (remaining <= 0) delete latest.pages[day];
          else latest.pages[day] = remaining;
          dirty = true;
        }
      }),
    ]);
    if (dirty) write(read());
  } finally {
    flushing = false;
  }
}

function hasKeys(obj: Record<string, unknown>): boolean {
  for (const k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) return true;
  }
  return false;
}

export const hasPendingSaves = () => {
  const o = read();
  return hasKeys(o.progress) || hasKeys(o.pages);
};
