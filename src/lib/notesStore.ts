import { supabase } from "./supabase";
import { isOffline } from "./offline";
import type { HighlightStyle, InkStroke, NotebookNote, PageDoodle, StickyColor, StickyNote } from "./types";

const META_KEY = "lemon-ann-meta-v1";
const STICKIES_KEY = "lemon-stickies-v1";
const DOODLES_KEY = "lemon-doodles-v1";
const NOTEBOOK_KEY = "lemon-notebook-v1";

export type AnnotationExtra = {
  color?: string | null;
  style?: HighlightStyle | null;
  tags?: string[] | null;
  doodle?: InkStroke[] | null;
};

export function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or private mode */
  }
}

function isSchemaError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "42703" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the") ||
    msg.includes("schema cache")
  );
}

// ---- Annotation rich metadata (color, style, tags, doodle) --------------------

export function readAnnotationMetaMap(): Record<string, AnnotationExtra> {
  return readJson<Record<string, AnnotationExtra>>(META_KEY, {});
}

export function saveAnnotationMetaLocal(id: string, extra: AnnotationExtra) {
  const map = readAnnotationMetaMap();
  const prev = map[id] ?? {};
  map[id] = { ...prev, ...extra };
  writeJson(META_KEY, map);
}

export function enrichAnnotation<T extends { id: string } & AnnotationExtra>(row: T): T {
  const local = readAnnotationMetaMap()[row.id];
  if (!local) return row;
  return {
    ...row,
    color: row.color ?? local.color ?? null,
    style: row.style ?? local.style ?? null,
    tags: row.tags?.length ? row.tags : local.tags ?? null,
    doodle: row.doodle?.length ? row.doodle : local.doodle ?? null,
  };
}

export function enrichAnnotations<T extends { id: string } & AnnotationExtra>(rows: readonly T[]): T[] {
  const map = readAnnotationMetaMap();
  if (!Object.keys(map).length) return [...rows];
  return rows.map((row) => {
    const local = map[row.id];
    if (!local) return row;
    return {
      ...row,
      color: row.color ?? local.color ?? null,
      style: row.style ?? local.style ?? null,
      tags: row.tags?.length ? row.tags : local.tags ?? null,
      doodle: row.doodle?.length ? row.doodle : local.doodle ?? null,
    };
  });
}

/** Insert into `annotations`, gracefully falling back if rich columns haven't been migrated yet. */
export async function insertAnnotationResilient<T extends { id: string } & AnnotationExtra>(
  baseRow: Record<string, unknown>,
  extra: AnnotationExtra,
): Promise<{ data: T | null; error: unknown }> {
  const full = {
    ...baseRow,
    ...(extra.color !== undefined ? { color: extra.color } : {}),
    ...(extra.style !== undefined ? { style: extra.style } : {}),
    ...(extra.tags !== undefined ? { tags: extra.tags } : {}),
    ...(extra.doodle !== undefined ? { doodle: extra.doodle } : {}),
  };
  const first = await supabase.from("annotations").insert(full).select().single();
  if (!first.error && first.data) {
    saveAnnotationMetaLocal(first.data.id, extra);
    return { data: enrichAnnotation(first.data as T), error: null };
  }
  if (isSchemaError(first.error)) {
    const retry = await supabase.from("annotations").insert(baseRow).select().single();
    if (!retry.error && retry.data) {
      saveAnnotationMetaLocal(retry.data.id, extra);
      return { data: enrichAnnotation(retry.data as T), error: null };
    }
    return { data: null, error: retry.error };
  }
  return { data: null, error: first.error };
}

/** Update an existing annotation, gracefully persisting rich fields locally if DB columns aren't migrated yet. */
export async function updateAnnotationResilient<T extends { id: string } & AnnotationExtra>(
  id: string,
  basePatch: Record<string, unknown>,
  extraPatch: AnnotationExtra,
  fallbackCurrent: T,
): Promise<{ data: T | null; error: unknown }> {
  const full = {
    ...basePatch,
    ...(extraPatch.color !== undefined ? { color: extraPatch.color } : {}),
    ...(extraPatch.style !== undefined ? { style: extraPatch.style } : {}),
    ...(extraPatch.tags !== undefined ? { tags: extraPatch.tags } : {}),
    ...(extraPatch.doodle !== undefined ? { doodle: extraPatch.doodle } : {}),
  };
  const first = await supabase.from("annotations").update(full).eq("id", id).select().single();
  if (!first.error && first.data) {
    saveAnnotationMetaLocal(id, extraPatch);
    return { data: enrichAnnotation(first.data as T), error: null };
  }
  if (isSchemaError(first.error)) {
    saveAnnotationMetaLocal(id, extraPatch);
    if (Object.keys(basePatch).length > 0) {
      const retry = await supabase.from("annotations").update(basePatch).eq("id", id).select().single();
      if (!retry.error && retry.data) {
        return { data: enrichAnnotation(retry.data as T), error: null };
      }
      return { data: null, error: retry.error };
    }
    return { data: enrichAnnotation({ ...fallbackCurrent, ...extraPatch }), error: null };
  }
  return { data: null, error: first.error };
}

// ---- Sticky Notes -------------------------------------------------------------

function readLocalStickies(): StickyNote[] {
  return readJson<StickyNote[]>(STICKIES_KEY, []);
}

function writeLocalStickies(list: StickyNote[]) {
  writeJson(STICKIES_KEY, list);
}

function mergeById<T extends { id: string; updated_at?: string }>(remote: T[], local: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of local) map.set(item.id, item);
  for (const item of remote) {
    const existing = map.get(item.id);
    if (!existing || (item.updated_at ?? "") >= (existing.updated_at ?? "")) {
      map.set(item.id, item);
    }
  }
  return [...map.values()];
}

export async function loadStickyNotes(filter?: { bookId?: string; paperId?: string }): Promise<StickyNote[]> {
  const localAll = readLocalStickies();
  const matchFilter = (s: StickyNote) =>
    filter?.bookId ? s.book_id === filter.bookId : filter?.paperId ? s.paper_id === filter.paperId : true;

  if (isOffline()) return localAll.filter(matchFilter);

  let q = supabase.from("sticky_notes").select("*").order("created_at", { ascending: false });
  if (filter?.bookId) q = q.eq("book_id", filter.bookId);
  if (filter?.paperId) q = q.eq("paper_id", filter.paperId);

  const { data, error } = await q;
  if (error || !data) {
    return localAll.filter(matchFilter);
  }
  const remote = data as StickyNote[];
  // Replace local cache entries for this scope with remote truth
  const outside = localAll.filter((s) => !matchFilter(s));
  const merged = mergeById(remote, []);
  writeLocalStickies([...outside, ...merged]);
  return merged;
}

export async function createStickyNote(input: {
  reader_id: string;
  book_id?: string | null;
  paper_id?: string | null;
  cfi?: string | null;
  page?: number | null;
  fraction?: number;
  x?: number;
  y?: number;
  body: string;
  color?: StickyColor;
  emoji?: string | null;
  doodle?: InkStroke[] | null;
  pinned?: boolean;
}): Promise<StickyNote> {
  const now = new Date().toISOString();
  const row: StickyNote = {
    id: makeId(),
    reader_id: input.reader_id,
    book_id: input.book_id ?? null,
    paper_id: input.paper_id ?? null,
    cfi: input.cfi ?? null,
    page: input.page ?? null,
    fraction: input.fraction ?? 0,
    x: input.x ?? 0.5,
    y: input.y ?? 0.25,
    body: input.body,
    color: input.color ?? "lemon",
    emoji: input.emoji ?? null,
    doodle: input.doodle?.length ? input.doodle : null,
    pinned: input.pinned ?? false,
    created_at: now,
    updated_at: now,
  };

  writeLocalStickies([row, ...readLocalStickies().filter((x) => x.id !== row.id)]);
  if (!isOffline()) {
    const { data, error } = await supabase.from("sticky_notes").insert(row).select().single();
    if (!error && data) {
      const saved = data as StickyNote;
      writeLocalStickies([saved, ...readLocalStickies().filter((x) => x.id !== saved.id)]);
      return saved;
    }
  }
  return row;
}

export async function updateStickyNote(
  id: string,
  patch: Partial<Pick<StickyNote, "body" | "color" | "emoji" | "doodle" | "x" | "y" | "pinned">>,
): Promise<StickyNote | null> {
  const updated_at = new Date().toISOString();
  const local = readLocalStickies();
  const existing = local.find((x) => x.id === id);
  const next: StickyNote | null = existing ? { ...existing, ...patch, updated_at } : null;
  if (next) {
    writeLocalStickies(local.map((x) => (x.id === id ? next : x)));
  }
  if (!isOffline()) {
    const { data, error } = await supabase
      .from("sticky_notes")
      .update({ ...patch, updated_at })
      .eq("id", id)
      .select()
      .single();
    if (!error && data) {
      const saved = data as StickyNote;
      writeLocalStickies([saved, ...readLocalStickies().filter((x) => x.id !== id)]);
      return saved;
    }
  }
  return next;
}

export async function deleteStickyNote(id: string): Promise<void> {
  writeLocalStickies(readLocalStickies().filter((x) => x.id !== id));
  if (!isOffline()) {
    await supabase.from("sticky_notes").delete().eq("id", id);
  }
}

// ---- Page Doodles (on-page pen & freehand highlighter strokes) ----------------

function readLocalDoodles(): PageDoodle[] {
  return readJson<PageDoodle[]>(DOODLES_KEY, []);
}

function writeLocalDoodles(list: PageDoodle[]) {
  writeJson(DOODLES_KEY, list);
}

export async function loadPageDoodles(filter: { bookId?: string; paperId?: string }): Promise<PageDoodle[]> {
  const localAll = readLocalDoodles();
  const matchFilter = (d: PageDoodle) =>
    filter.bookId ? d.book_id === filter.bookId : filter.paperId ? d.paper_id === filter.paperId : true;

  if (isOffline()) return localAll.filter(matchFilter);

  let q = supabase.from("page_doodles").select("*");
  if (filter.bookId) q = q.eq("book_id", filter.bookId);
  if (filter.paperId) q = q.eq("paper_id", filter.paperId);

  const { data, error } = await q;
  if (error || !data) {
    return localAll.filter(matchFilter);
  }
  const remote = data as PageDoodle[];
  const outside = localAll.filter((d) => !matchFilter(d));
  writeLocalDoodles([...outside, ...remote]);
  return remote;
}

export async function upsertPageDoodle(input: {
  id?: string;
  reader_id: string;
  book_id?: string | null;
  paper_id?: string | null;
  cfi?: string | null;
  page?: number | null;
  fraction: number;
  strokes: InkStroke[];
}): Promise<PageDoodle | null> {
  const updated_at = new Date().toISOString();
  const local = readLocalDoodles();

  // If strokes are empty, delete the doodle record cleanly
  if (input.strokes.length === 0) {
    if (input.id) {
      writeLocalDoodles(local.filter((d) => d.id !== input.id));
      if (!isOffline()) await supabase.from("page_doodles").delete().eq("id", input.id);
    }
    return null;
  }

  const row: PageDoodle = {
    id: input.id ?? makeId(),
    reader_id: input.reader_id,
    book_id: input.book_id ?? null,
    paper_id: input.paper_id ?? null,
    cfi: input.cfi ?? null,
    page: input.page ?? null,
    fraction: input.fraction,
    strokes: input.strokes,
    updated_at,
  };
  writeLocalDoodles([row, ...local.filter((d) => d.id !== row.id)]);

  if (!isOffline()) {
    const { data, error } = await supabase.from("page_doodles").upsert(row).select().single();
    if (!error && data) {
      const saved = data as PageDoodle;
      writeLocalDoodles([saved, ...readLocalDoodles().filter((d) => d.id !== saved.id)]);
      return saved;
    }
  }
  return row;
}

// ---- Standalone Notebook Notes ------------------------------------------------

function readLocalNotebook(): NotebookNote[] {
  return readJson<NotebookNote[]>(NOTEBOOK_KEY, []);
}

function writeLocalNotebook(list: NotebookNote[]) {
  writeJson(NOTEBOOK_KEY, list);
}

export async function loadNotebookNotes(): Promise<NotebookNote[]> {
  const local = readLocalNotebook();
  if (isOffline()) return local;
  const { data, error } = await supabase
    .from("notebook_notes")
    .select("*")
    .order("pinned", { ascending: false })
    .order("updated_at", { ascending: false });
  if (error || !data) return local;
  const remote = data as NotebookNote[];
  writeLocalNotebook(remote);
  return remote;
}

export async function createNotebookNote(input: {
  reader_id: string;
  book_id?: string | null;
  paper_id?: string | null;
  title: string;
  body: string;
  color?: StickyColor;
  tags?: string[];
  doodle?: InkStroke[] | null;
  pinned?: boolean;
}): Promise<NotebookNote> {
  const now = new Date().toISOString();
  const row: NotebookNote = {
    id: makeId(),
    reader_id: input.reader_id,
    book_id: input.book_id ?? null,
    paper_id: input.paper_id ?? null,
    title: input.title,
    body: input.body,
    color: input.color ?? "paper",
    tags: input.tags ?? [],
    doodle: input.doodle?.length ? input.doodle : null,
    pinned: input.pinned ?? false,
    created_at: now,
    updated_at: now,
  };
  writeLocalNotebook([row, ...readLocalNotebook().filter((x) => x.id !== row.id)]);
  if (!isOffline()) {
    const { data, error } = await supabase.from("notebook_notes").insert(row).select().single();
    if (!error && data) {
      const saved = data as NotebookNote;
      writeLocalNotebook([saved, ...readLocalNotebook().filter((x) => x.id !== saved.id)]);
      return saved;
    }
  }
  return row;
}

export async function updateNotebookNote(
  id: string,
  patch: Partial<Pick<NotebookNote, "title" | "body" | "color" | "tags" | "doodle" | "pinned" | "book_id" | "paper_id">>,
): Promise<NotebookNote | null> {
  const updated_at = new Date().toISOString();
  const local = readLocalNotebook();
  const existing = local.find((x) => x.id === id);
  const next: NotebookNote | null = existing ? { ...existing, ...patch, updated_at } : null;
  if (next) writeLocalNotebook(local.map((x) => (x.id === id ? next : x)));
  if (!isOffline()) {
    const { data, error } = await supabase
      .from("notebook_notes")
      .update({ ...patch, updated_at })
      .eq("id", id)
      .select()
      .single();
    if (!error && data) {
      const saved = data as NotebookNote;
      writeLocalNotebook([saved, ...readLocalNotebook().filter((x) => x.id !== id)]);
      return saved;
    }
  }
  return next;
}

export async function deleteNotebookNote(id: string): Promise<void> {
  writeLocalNotebook(readLocalNotebook().filter((x) => x.id !== id));
  if (!isOffline()) {
    await supabase.from("notebook_notes").delete().eq("id", id);
  }
}
