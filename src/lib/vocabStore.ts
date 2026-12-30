import { supabase } from "./supabase";
import { isOffline } from "./offline";
import { makeId } from "./notesStore";
import { normalizeWord } from "./dictionary";
import type { VocabStatus, VocabWord } from "./types";

const VOCAB_KEY = "lemon-vocab-v1";

function readLocalVocab(): VocabWord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(VOCAB_KEY);
    return raw ? (JSON.parse(raw) as VocabWord[]) : [];
  } catch {
    return [];
  }
}

function writeLocalVocab(list: VocabWord[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(VOCAB_KEY, JSON.stringify(list));
  } catch {
    /* storage full or private mode */
  }
}

function mergeVocab(remote: VocabWord[], local: VocabWord[]): VocabWord[] {
  const map = new Map<string, VocabWord>();
  for (const item of local) map.set(item.id, item);
  for (const item of remote) {
    const existing = map.get(item.id);
    if (!existing || item.updated_at >= existing.updated_at) {
      map.set(item.id, item);
    }
  }
  return [...map.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function loadVocabWords(filter?: { readerId?: string; bookId?: string; paperId?: string }): Promise<VocabWord[]> {
  const localAll = readLocalVocab();
  const match = (w: VocabWord) =>
    (!filter?.readerId || w.reader_id === filter.readerId) &&
    (!filter?.bookId || w.book_id === filter.bookId) &&
    (!filter?.paperId || w.paper_id === filter.paperId);

  if (isOffline()) return localAll.filter(match);

  let q = supabase.from("vocab_words").select("*").order("created_at", { ascending: false });
  if (filter?.readerId) q = q.eq("reader_id", filter.readerId);
  if (filter?.bookId) q = q.eq("book_id", filter.bookId);
  if (filter?.paperId) q = q.eq("paper_id", filter.paperId);

  const { data, error } = await q;
  if (error || !data) {
    return localAll.filter(match);
  }
  const remote = data as VocabWord[];
  const outside = localAll.filter((w) => !match(w));
  const merged = mergeVocab(remote, localAll.filter(match));
  writeLocalVocab([...outside, ...merged]);
  return merged;
}

export function findLocalVocabWord(rawWord: string, readerId?: string): VocabWord | null {
  const target = normalizeWord(rawWord);
  if (!target) return null;
  const list = readLocalVocab();
  return (
    list.find(
      (w) => normalizeWord(w.word) === target && (!readerId || w.reader_id === readerId),
    ) ?? null
  );
}

export async function stashVocabWord(input: {
  reader_id: string;
  word: string;
  phonetic?: string | null;
  part_of_speech?: string | null;
  definition: string;
  example?: string | null;
  context?: string | null;
  audio_url?: string | null;
  book_id?: string | null;
  paper_id?: string | null;
  cfi?: string | null;
  page?: number | null;
  status?: VocabStatus;
  note?: string | null;
}): Promise<VocabWord> {
  const cleanWord = normalizeWord(input.word) || input.word.trim();
  const existing = findLocalVocabWord(cleanWord, input.reader_id);
  if (existing) {
    return updateVocabWord(existing.id, {
      definition: input.definition || existing.definition,
      phonetic: input.phonetic ?? existing.phonetic,
      part_of_speech: input.part_of_speech ?? existing.part_of_speech,
      example: input.example ?? existing.example,
      context: input.context ?? existing.context,
      audio_url: input.audio_url ?? existing.audio_url,
      note: input.note !== undefined ? input.note : existing.note,
      status: input.status ?? existing.status,
    });
  }

  const now = new Date().toISOString();
  const row: VocabWord = {
    id: makeId(),
    reader_id: input.reader_id,
    word: cleanWord,
    phonetic: input.phonetic ?? null,
    part_of_speech: input.part_of_speech ?? null,
    definition: input.definition.trim(),
    example: input.example ?? null,
    context: input.context ?? null,
    audio_url: input.audio_url ?? null,
    book_id: input.book_id ?? null,
    paper_id: input.paper_id ?? null,
    cfi: input.cfi ?? null,
    page: input.page ?? null,
    status: input.status ?? "learning",
    note: input.note?.trim() || null,
    created_at: now,
    updated_at: now,
  };

  writeLocalVocab([row, ...readLocalVocab().filter((x) => x.id !== row.id)]);
  if (!isOffline()) {
    const { data, error } = await supabase.from("vocab_words").insert(row).select().single();
    if (!error && data) {
      const saved = data as VocabWord;
      writeLocalVocab([saved, ...readLocalVocab().filter((x) => x.id !== saved.id)]);
      return saved;
    }
  }
  return row;
}

export async function updateVocabWord(
  id: string,
  patch: Partial<
    Pick<
      VocabWord,
      "definition" | "phonetic" | "part_of_speech" | "example" | "context" | "audio_url" | "status" | "note"
    >
  >,
): Promise<VocabWord> {
  const now = new Date().toISOString();
  const list = readLocalVocab();
  const current = list.find((w) => w.id === id);
  const updated: VocabWord = current
    ? { ...current, ...patch, updated_at: now }
    : {
        id,
        reader_id: "",
        word: "",
        phonetic: null,
        part_of_speech: null,
        definition: "",
        example: null,
        context: null,
        audio_url: null,
        book_id: null,
        paper_id: null,
        cfi: null,
        page: null,
        status: "learning",
        note: null,
        created_at: now,
        updated_at: now,
        ...patch,
      };

  writeLocalVocab([updated, ...list.filter((w) => w.id !== id)]);
  if (!isOffline()) {
    const { data, error } = await supabase
      .from("vocab_words")
      .update({ ...patch, updated_at: now })
      .eq("id", id)
      .select()
      .single();
    if (!error && data) {
      const saved = data as VocabWord;
      writeLocalVocab([saved, ...readLocalVocab().filter((w) => w.id !== saved.id)]);
      return saved;
    }
  }
  return updated;
}

export async function deleteVocabWord(id: string): Promise<void> {
  writeLocalVocab(readLocalVocab().filter((w) => w.id !== id));
  if (!isOffline()) {
    await supabase.from("vocab_words").delete().eq("id", id);
  }
}
