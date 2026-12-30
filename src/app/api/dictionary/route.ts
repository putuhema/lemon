import {
  candidateLemmas,
  normalizeWord,
  parseDictionaryApiResponse,
  parseWiktionaryResponse,
  type DictionaryEntry,
} from "@/lib/dictionary";

async function fetchFromDictionaryApi(term: string): Promise<DictionaryEntry | null> {
  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(term)}`, {
      headers: { Accept: "application/json" },
      next: { revalidate: 86400 },
    });
    if (!res.ok) return null;
    const json = await res.json();
    return parseDictionaryApiResponse(json);
  } catch {
    return null;
  }
}

async function fetchFromWiktionary(term: string): Promise<DictionaryEntry | null> {
  try {
    const res = await fetch(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(term)}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": "LemonReader/1.0 (https://github.com)",
      },
      next: { revalidate: 86400 },
    });
    if (!res.ok) return null;
    const json = await res.json();
    return parseWiktionaryResponse(term, json);
  } catch {
    return null;
  }
}

async function resolveEntry(word: string): Promise<DictionaryEntry | null> {
  const direct = (await fetchFromDictionaryApi(word)) ?? (await fetchFromWiktionary(word));
  if (direct) return direct;

  // Try simple lemma forms (e.g. plurals, past tense, -ing, -ly)
  for (const lemma of candidateLemmas(word)) {
    const entry = (await fetchFromDictionaryApi(lemma)) ?? (await fetchFromWiktionary(lemma));
    if (entry) return entry;
  }
  return null;
}

/** Looks up an English word's meaning using Free Dictionary API with Wiktionary fallback. */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const raw = searchParams.get("word") ?? "";
  const word = normalizeWord(raw);

  if (!word || word.length > 64) {
    return Response.json({ error: "Invalid word" }, { status: 400 });
  }

  const entry = await resolveEntry(word);
  if (!entry) {
    return Response.json({ error: "Word not found", word }, { status: 404 });
  }

  return Response.json(entry, {
    headers: {
      "Cache-Control": "public, max-age=86400, s-maxage=86400",
    },
  });
}
