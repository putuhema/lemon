import type { VocabStatus, VocabWord } from "./types";

export type DictionaryDefinition = {
  definition: string;
  example?: string;
  synonyms?: string[];
};

export type DictionaryMeaning = {
  partOfSpeech: string;
  definitions: DictionaryDefinition[];
  synonyms?: string[];
  antonyms?: string[];
};

export type DictionaryEntry = {
  word: string;
  phonetic?: string;
  audioUrl?: string;
  origin?: string;
  meanings: DictionaryMeaning[];
  source: "dictionaryapi" | "wiktionary";
};

export type WordAtPoint = {
  word: string;
  context: string;
};

const DICT_CACHE_KEY = "lemon-dict-cache-v1";
const DICT_CACHE_LIMIT = 200;

/** Strips leading/trailing punctuation, quotes, brackets, and collapses whitespace. */
export function normalizeWord(raw: string): string {
  return raw
    .trim()
    .replace(/^[^a-zA-Z\u00C0-\u024F0-9]+|[^a-zA-Z\u00C0-\u024F0-9]+$/g, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/**
 * Extracts a lookable single word (or short 2-word term) from selected text.
 * Returns `null` if the selection is empty, too long, numeric-only, or a multi-word passage.
 */
export function extractLookupWord(raw: string): string | null {
  const cleaned = normalizeWord(raw);
  if (!cleaned || cleaned.length > 48) return null;
  const parts = cleaned.split(" ").filter(Boolean);
  if (parts.length === 0 || parts.length > 2) return null;
  // Must contain at least one letter
  if (!/[a-zA-Z\u00C0-\u024F]/.test(cleaned)) return null;
  // Reject strings with weird symbols inside
  if (/[^a-zA-Z\u00C0-\u024F'’ -]/.test(cleaned)) return null;
  return cleaned;
}

/** True if the raw string looks like a single word or short term worth showing "Define" for. */
export function isLookupCandidate(raw: string): boolean {
  return extractLookupWord(raw) !== null;
}

/** Generates simple English lemma candidates when an inflected form isn't found directly. */
export function candidateLemmas(word: string): string[] {
  const w = normalizeWord(word);
  if (!w || w.includes(" ") || w.length < 4) return [];
  const out: string[] = [];
  const push = (cand: string) => {
    if (cand.length >= 2 && cand !== w && !out.includes(cand)) out.push(cand);
  };
  if (w.endsWith("'s") || w.endsWith("s'")) push(w.slice(0, -2));
  if (w.endsWith("ies") && w.length > 4) push(`${w.slice(0, -3)}y`);
  if (w.endsWith("ves") && w.length > 4) {
    push(`${w.slice(0, -3)}f`);
    push(`${w.slice(0, -3)}fe`);
  }
  if (w.endsWith("es") && w.length > 4) push(w.slice(0, -2));
  if (w.endsWith("s") && !w.endsWith("ss") && w.length > 3) push(w.slice(0, -1));
  if (w.endsWith("ied") && w.length > 4) push(`${w.slice(0, -3)}y`);
  if (w.endsWith("ed") && w.length > 4) {
    push(w.slice(0, -2));
    push(w.slice(0, -1));
    // Doubled final consonant: "stopped" -> "stop"
    const stem = w.slice(0, -2);
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }
  if (w.endsWith("ing") && w.length > 5) {
    const stem = w.slice(0, -3);
    push(stem);
    push(`${stem}e`);
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }
  if (w.endsWith("ily") && w.length > 5) push(`${w.slice(0, -3)}y`);
  if (w.endsWith("ly") && w.length > 4) push(w.slice(0, -2));
  return out;
}

/** Strips HTML tags cleanly (used for Wiktionary HTML definitions). */
export function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Parses Free Dictionary API (dictionaryapi.dev) JSON response into a normalized DictionaryEntry. */
export function parseDictionaryApiResponse(data: unknown): DictionaryEntry | null {
  if (!Array.isArray(data) || data.length === 0) return null;
  const first = data[0] as Record<string, unknown> | undefined;
  if (!first || typeof first.word !== "string") return null;

  let phonetic: string | undefined =
    typeof first.phonetic === "string" && first.phonetic.trim() ? first.phonetic.trim() : undefined;
  let audioUrl: string | undefined;

  for (const item of data as Array<Record<string, unknown>>) {
    const phonetics = Array.isArray(item.phonetics) ? (item.phonetics as Array<Record<string, unknown>>) : [];
    for (const p of phonetics) {
      if (!phonetic && typeof p.text === "string" && p.text.trim()) {
        phonetic = p.text.trim();
      }
      if (!audioUrl && typeof p.audio === "string" && p.audio.trim()) {
        audioUrl = p.audio.trim();
      }
    }
  }

  const meaningMap = new Map<string, DictionaryMeaning>();
  for (const item of data as Array<Record<string, unknown>>) {
    const rawMeanings = Array.isArray(item.meanings) ? (item.meanings as Array<Record<string, unknown>>) : [];
    for (const m of rawMeanings) {
      const pos = typeof m.partOfSpeech === "string" && m.partOfSpeech.trim() ? m.partOfSpeech.trim() : "word";
      const rawDefs = Array.isArray(m.definitions) ? (m.definitions as Array<Record<string, unknown>>) : [];
      const defs: DictionaryDefinition[] = [];
      for (const d of rawDefs) {
        if (typeof d.definition !== "string" || !d.definition.trim()) continue;
        const syns = Array.isArray(d.synonyms)
          ? (d.synonyms.filter((s): s is string => typeof s === "string" && s.trim().length > 0).slice(0, 6))
          : undefined;
        defs.push({
          definition: d.definition.trim(),
          example: typeof d.example === "string" && d.example.trim() ? d.example.trim() : undefined,
          synonyms: syns?.length ? syns : undefined,
        });
      }
      if (defs.length === 0) continue;

      const existing = meaningMap.get(pos);
      const topSyns = Array.isArray(m.synonyms)
        ? m.synonyms.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        : [];
      const topAnts = Array.isArray(m.antonyms)
        ? m.antonyms.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        : [];

      if (existing) {
        for (const d of defs) {
          if (!existing.definitions.some((e) => e.definition === d.definition)) {
            existing.definitions.push(d);
          }
        }
        const mergedSyns = Array.from(new Set([...(existing.synonyms ?? []), ...topSyns])).slice(0, 8);
        const mergedAnts = Array.from(new Set([...(existing.antonyms ?? []), ...topAnts])).slice(0, 6);
        existing.synonyms = mergedSyns.length ? mergedSyns : undefined;
        existing.antonyms = mergedAnts.length ? mergedAnts : undefined;
      } else {
        meaningMap.set(pos, {
          partOfSpeech: pos,
          definitions: defs.slice(0, 6),
          synonyms: topSyns.length ? Array.from(new Set(topSyns)).slice(0, 8) : undefined,
          antonyms: topAnts.length ? Array.from(new Set(topAnts)).slice(0, 6) : undefined,
        });
      }
    }
  }

  const meanings = [...meaningMap.values()];
  if (meanings.length === 0) return null;

  return {
    word: first.word.trim(),
    phonetic,
    audioUrl,
    origin: typeof first.origin === "string" && first.origin.trim() ? first.origin.trim() : undefined,
    meanings,
    source: "dictionaryapi",
  };
}

/** Parses Wiktionary REST API `/page/definition/<word>` JSON response into a DictionaryEntry. */
export function parseWiktionaryResponse(word: string, data: unknown): DictionaryEntry | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const entries = Array.isArray(record.en) ? (record.en as Array<Record<string, unknown>>) : null;
  if (!entries || entries.length === 0) return null;

  const meanings: DictionaryMeaning[] = [];
  for (const e of entries) {
    const pos =
      typeof e.partOfSpeech === "string" && e.partOfSpeech.trim()
        ? e.partOfSpeech.trim().toLowerCase()
        : "word";
    const rawDefs = Array.isArray(e.definitions) ? (e.definitions as Array<Record<string, unknown>>) : [];
    const defs: DictionaryDefinition[] = [];
    for (const d of rawDefs) {
      if (typeof d.definition !== "string") continue;
      const clean = stripHtmlTags(d.definition);
      if (!clean) continue;
      let example: string | undefined;
      if (Array.isArray(d.examples) && typeof d.examples[0] === "string") {
        const ex = stripHtmlTags(d.examples[0]);
        if (ex) example = ex;
      } else if (Array.isArray(d.parsedExamples) && d.parsedExamples[0] && typeof d.parsedExamples[0] === "object") {
        const rawEx = (d.parsedExamples[0] as Record<string, unknown>).example;
        if (typeof rawEx === "string") {
          const ex = stripHtmlTags(rawEx);
          if (ex) example = ex;
        }
      }
      defs.push({ definition: clean, example });
      if (defs.length >= 5) break;
    }
    if (defs.length > 0) {
      meanings.push({ partOfSpeech: pos, definitions: defs });
    }
  }

  if (meanings.length === 0) return null;
  return {
    word: normalizeWord(word) || word.trim(),
    meanings,
    source: "wiktionary",
  };
}

// ---- DOM word-at-point & context extraction ---------------------------------

const WORD_CHAR = /[a-zA-Z\u00C0-\u024F'’-]/;

function extractSentenceAround(fullText: string, start: number, end: number, maxLen = 180): string {
  const clean = fullText.replace(/\s+/g, " ");
  if (!clean.trim()) return "";
  // Walk back to sentence boundary or ~90 chars
  let s = Math.max(0, start - 90);
  const pre = fullText.slice(s, start);
  const sentenceStart = Math.max(pre.lastIndexOf(". "), pre.lastIndexOf("! "), pre.lastIndexOf("? "), pre.lastIndexOf("\n"));
  if (sentenceStart >= 0) s += sentenceStart + 2;

  let e = Math.min(fullText.length, end + 90);
  const post = fullText.slice(end, e);
  const match = post.match(/[.!?](\s|$)|\n/);
  if (match && match.index !== undefined) e = end + match.index + 1;

  const snippet = fullText.slice(s, e).replace(/\s+/g, " ").trim();
  if (snippet.length <= maxLen) return snippet;
  return `${snippet.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Extracts the word directly under `(clientX, clientY)` in `doc` (works in main document and foliate iframes),
 * along with its surrounding sentence for context.
 */
export function extractWordAtPoint(doc: Document, clientX: number, clientY: number): WordAtPoint | null {
  let node: Node | null = null;
  let offset = 0;

  const docAny = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };

  if (typeof docAny.caretPositionFromPoint === "function") {
    const pos = docAny.caretPositionFromPoint(clientX, clientY);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (typeof docAny.caretRangeFromPoint === "function") {
    const range = docAny.caretRangeFromPoint(clientX, clientY);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }

  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const text = node.textContent ?? "";
  if (!text) return null;

  // Adjust offset if right at the end of a word
  let idx = Math.min(Math.max(0, offset), text.length - 1);
  if (!WORD_CHAR.test(text[idx] ?? "") && idx > 0 && WORD_CHAR.test(text[idx - 1] ?? "")) {
    idx -= 1;
  }
  if (!WORD_CHAR.test(text[idx] ?? "")) return null;

  let start = idx;
  let end = idx;
  while (start > 0 && WORD_CHAR.test(text[start - 1])) start--;
  while (end < text.length && WORD_CHAR.test(text[end])) end++;

  const rawWord = text.slice(start, end);
  const word = extractLookupWord(rawWord);
  if (!word) return null;

  const blockText = (node.parentElement?.closest("p, li, blockquote, div, section")?.textContent ?? text) || text;
  const blockIdx = blockText.indexOf(rawWord);
  const context =
    blockIdx >= 0
      ? extractSentenceAround(blockText, blockIdx, blockIdx + rawWord.length)
      : extractSentenceAround(text, start, end);

  return { word, context };
}

/** Extracts surrounding sentence context from a DOM Range (e.g. a highlighted word). */
export function extractContextFromRange(range: Range, maxLen = 180): string {
  const container =
    range.startContainer.nodeType === Node.TEXT_NODE
      ? range.startContainer.parentElement
      : (range.startContainer as HTMLElement | null);
  const block = container?.closest?.("p, li, blockquote, div, section");
  const fullText = (block?.textContent ?? range.startContainer.textContent ?? "").replace(/\s+/g, " ").trim();
  const selected = range.toString().replace(/\s+/g, " ").trim();
  if (!fullText || !selected) return "";
  const idx = fullText.indexOf(selected);
  if (idx < 0) return fullText.slice(0, maxLen);
  return extractSentenceAround(fullText, idx, idx + selected.length, maxLen);
}

// ---- Client-side lookup with in-memory + localStorage LRU cache -------------

const memoryCache = new Map<string, DictionaryEntry>();

function readDiskCache(): Record<string, DictionaryEntry> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(DICT_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, DictionaryEntry>) : {};
  } catch {
    return {};
  }
}

function writeDiskCache(key: string, entry: DictionaryEntry) {
  if (typeof window === "undefined") return;
  try {
    const cache = readDiskCache();
    delete cache[key];
    cache[key] = entry;
    const keys = Object.keys(cache);
    if (keys.length > DICT_CACHE_LIMIT) {
      for (const old of keys.slice(0, keys.length - DICT_CACHE_LIMIT)) {
        delete cache[old];
      }
    }
    localStorage.setItem(DICT_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* storage full or private mode */
  }
}

export function getCachedDefinition(rawWord: string): DictionaryEntry | null {
  const key = normalizeWord(rawWord);
  if (!key) return null;
  const mem = memoryCache.get(key);
  if (mem) return mem;
  const disk = readDiskCache()[key];
  if (disk) {
    memoryCache.set(key, disk);
    return disk;
  }
  return null;
}

export type LookupResult =
  | { ok: true; entry: DictionaryEntry; cached: boolean }
  | { ok: false; word: string; reason: "not_found" | "offline" | "error" };

/** Looks up a word using local cache first, then Lemon's `/api/dictionary` endpoint. */
export async function lookupWord(rawWord: string, signal?: AbortSignal): Promise<LookupResult> {
  const word = normalizeWord(rawWord);
  if (!word) return { ok: false, word: rawWord, reason: "not_found" };

  const cached = getCachedDefinition(word);
  if (cached) return { ok: true, entry: cached, cached: true };

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, word, reason: "offline" };
  }

  try {
    const res = await fetch(`/api/dictionary?word=${encodeURIComponent(word)}`, { signal });
    if (res.status === 404) {
      return { ok: false, word, reason: "not_found" };
    }
    if (!res.ok) {
      return { ok: false, word, reason: "error" };
    }
    const entry = (await res.json()) as DictionaryEntry;
    if (!entry || !entry.meanings?.length) {
      return { ok: false, word, reason: "not_found" };
    }
    memoryCache.set(word, entry);
    writeDiskCache(word, entry);
    return { ok: true, entry, cached: false };
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    return { ok: false, word, reason: typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "error" };
  }
}

/** Pronounces a word using its dictionary audio URL or falls back to Web Speech synthesis. */
export function pronounceWord(word: string, audioUrl?: string | null) {
  if (typeof window === "undefined") return;
  if (audioUrl) {
    try {
      const audio = new Audio(audioUrl);
      audio.play().catch(() => speakFallback(word));
      return;
    } catch {
      /* fall through to speechSynthesis */
    }
  }
  speakFallback(word);
}

function speakFallback(word: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(word);
    u.lang = "en-US";
    u.rate = 0.92;
    window.speechSynthesis.speak(u);
  } catch {
    /* ignore */
  }
}

// ---- Vocabulary mastery & export helpers ------------------------------------

export const VOCAB_STATUS_META: Record<
  VocabStatus,
  { label: string; dot: string; badgeBg: string; badgeText: string }
> = {
  learning: {
    label: "Learning",
    dot: "#E0AD00",
    badgeBg: "rgba(245, 203, 46, 0.28)",
    badgeText: "#8C6900",
  },
  familiar: {
    label: "Familiar",
    dot: "#4E94D4",
    badgeBg: "rgba(124, 184, 240, 0.26)",
    badgeText: "#1E5B94",
  },
  mastered: {
    label: "Mastered",
    dot: "#3C9D63",
    badgeBg: "rgba(126, 207, 152, 0.28)",
    badgeText: "#1F6F3D",
  },
};

export function cycleVocabStatus(status: VocabStatus): VocabStatus {
  if (status === "learning") return "familiar";
  if (status === "familiar") return "mastered";
  return "learning";
}

export function formatVocabAsMarkdown(words: readonly VocabWord[]): string {
  const lines: string[] = [
    "# Lemon Learned Words",
    "",
    `${words.length} word${words.length === 1 ? "" : "s"}`,
    "",
  ];
  for (const w of words) {
    const meta = [w.phonetic, w.part_of_speech, VOCAB_STATUS_META[w.status].label].filter(Boolean).join(" · ");
    lines.push(`## ${w.word}${meta ? ` _(${meta})_` : ""}`);
    lines.push(w.definition);
    if (w.example) lines.push(`> “${w.example}”`);
    if (w.context) lines.push(`- Context: “${w.context}”`);
    if (w.note) lines.push(`- Note: ${w.note}`);
    lines.push("");
  }
  return lines.join("\n").trim() + "\n";
}
