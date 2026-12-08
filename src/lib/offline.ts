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

function read(): Outbox {
  if (cachedOutbox) return cachedOutbox;
  try {
    const raw = localStorage.getItem(KEY);
    cachedOutbox = raw ? { progress: {}, pages: {}, ...JSON.parse(raw) } : { progress: {}, pages: {} };
  } catch {
    cachedOutbox = { progress: {}, pages: {} };
  }
  return cachedOutbox!;
}
function write(o: Outbox) {
  cachedOutbox = o;
  try {
    localStorage.setItem(KEY, JSON.stringify(o));
  } catch {
    // storage full or disabled
  }
}

/** Save your place, or keep it for later if there's no connection. */
export async function saveProgress(row: ProgressRow) {
  if (!isOffline()) {
    const { error } = await supabase.from("progress").upsert(row);
    if (!error) return;
  }
  const o = read();
  o.progress[`${row.reader_id}:${row.book_id}`] = row; // only the latest place matters
  write(o);
}

/** Count pages toward a day's streak later. */
export function queuePages(day: string, pages: number) {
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
          delete o.progress[key];
          dirty = true;
        }
      }),
      ...pageEntries.map(async ([day, pages]) => {
        const { error } = await supabase.rpc("log_reading", { p_day: day, p_pages: pages });
        if (!error) {
          delete o.pages[day];
          dirty = true;
        }
      }),
    ]);
    if (dirty) write(o);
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
