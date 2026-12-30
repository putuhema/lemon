import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  candidateLemmas,
  cycleVocabStatus,
  extractLookupWord,
  formatVocabAsMarkdown,
  isLookupCandidate,
  normalizeWord,
  parseDictionaryApiResponse,
  parseWiktionaryResponse,
  stripHtmlTags,
} from "@/lib/dictionary";
import type { VocabStatus, VocabWord } from "@/lib/types";

describe("dictionary helper library", () => {
  it("normalizeWord is idempotent and trims outer punctuation", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (raw) => {
        const once = normalizeWord(raw);
        const twice = normalizeWord(once);
        expect(twice).toBe(once);
        expect(once).toBe(once.toLowerCase());
      }),
    );
    expect(normalizeWord("  “Ephemeral!”  ")).toBe("ephemeral");
    expect(normalizeWord("(serendipity).")).toBe("serendipity");
    expect(normalizeWord("don’t")).toBe("don't");
  });

  it("extractLookupWord accepts 1–2 word terms and rejects long passages or numbers", () => {
    expect(extractLookupWord("  “Ubiquitous,” ")).toBe("ubiquitous");
    expect(extractLookupWord("well-known")).toBe("well-known");
    expect(extractLookupWord("ice cream")).toBe("ice cream");
    expect(extractLookupWord("12345")).toBeNull();
    expect(extractLookupWord("one two three words")).toBeNull();
    expect(extractLookupWord("   ")).toBeNull();
    expect(isLookupCandidate("mellifluous")).toBe(true);
    expect(isLookupCandidate("This is a full sentence from a book.")).toBe(false);
  });

  it("candidateLemmas produces reasonable English stems without duplicates", () => {
    expect(candidateLemmas("stories")).toContain("story");
    expect(candidateLemmas("stopped")).toContain("stop");
    expect(candidateLemmas("running")).toContain("run");
    expect(candidateLemmas("making")).toContain("make");
    expect(candidateLemmas("quietly")).toContain("quiet");
    expect(candidateLemmas("happily")).toContain("happy");

    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 30 }), (w) => {
        const lemmas = candidateLemmas(w);
        expect(new Set(lemmas).size).toBe(lemmas.length);
        expect(lemmas).not.toContain(normalizeWord(w));
      }),
    );
  });

  it("parseDictionaryApiResponse extracts phonetics, audio, and merged meanings", () => {
    const sample = [
      {
        word: "ephemeral",
        phonetic: "/ɪˈfɛm.ər.əl/",
        phonetics: [
          { text: "/ɪˈfɛm.ər.əl/", audio: "https://example.com/ephemeral.mp3" },
        ],
        meanings: [
          {
            partOfSpeech: "adjective",
            definitions: [
              {
                definition: "Lasting for a very short time.",
                example: "Fashions are ephemeral.",
                synonyms: ["transitory", "fleeting"],
              },
            ],
            synonyms: ["short-lived", "brief"],
            antonyms: ["permanent"],
          },
        ],
      },
    ];
    const parsed = parseDictionaryApiResponse(sample);
    expect(parsed).not.toBeNull();
    expect(parsed?.word).toBe("ephemeral");
    expect(parsed?.phonetic).toBe("/ɪˈfɛm.ər.əl/");
    expect(parsed?.audioUrl).toBe("https://example.com/ephemeral.mp3");
    expect(parsed?.meanings).toHaveLength(1);
    expect(parsed?.meanings[0].partOfSpeech).toBe("adjective");
    expect(parsed?.meanings[0].definitions[0].definition).toBe("Lasting for a very short time.");
    expect(parsed?.meanings[0].synonyms).toEqual(["short-lived", "brief"]);
    expect(parsed?.source).toBe("dictionaryapi");
  });

  it("parseWiktionaryResponse strips HTML tags cleanly", () => {
    expect(stripHtmlTags("<a href='/wiki/foo'>Fleeting</a> &amp; <i>brief</i>.")).toBe("Fleeting & brief.");
    const parsed = parseWiktionaryResponse("ephemeral", {
      en: [
        {
          partOfSpeech: "Adjective",
          definitions: [
            {
              definition: "Lasting for a <a href='#'>short</a> period of time.",
              examples: ["An <b>ephemeral</b> bloom."],
            },
          ],
        },
      ],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.source).toBe("wiktionary");
    expect(parsed?.meanings[0].partOfSpeech).toBe("adjective");
    expect(parsed?.meanings[0].definitions[0].definition).toBe("Lasting for a short period of time.");
    expect(parsed?.meanings[0].definitions[0].example).toBe("An ephemeral bloom.");
  });

  it("cycleVocabStatus forms a complete 3-cycle", () => {
    const statuses: VocabStatus[] = ["learning", "familiar", "mastered"];
    for (const s of statuses) {
      const next1 = cycleVocabStatus(s);
      const next2 = cycleVocabStatus(next1);
      const next3 = cycleVocabStatus(next2);
      expect(next1).not.toBe(s);
      expect(next2).not.toBe(next1);
      expect(next3).toBe(s);
    }
  });

  it("formatVocabAsMarkdown includes every word, definition, and context", () => {
    const words: VocabWord[] = [
      {
        id: "1",
        reader_id: "r1",
        word: "ephemeral",
        phonetic: "/ɪˈfɛm.ər.əl/",
        part_of_speech: "adjective",
        definition: "Lasting for a very short time.",
        example: "Fashions are ephemeral.",
        context: "The ephemeral glow of twilight faded.",
        audio_url: null,
        book_id: "b1",
        paper_id: null,
        cfi: null,
        page: null,
        status: "learning",
        note: "Remember: like a butterfly",
        created_at: "2026-12-30T00:00:00.000Z",
        updated_at: "2026-12-30T00:00:00.000Z",
      },
    ];
    const md = formatVocabAsMarkdown(words);
    expect(md).toContain("# Lemon Learned Words");
    expect(md).toContain("## ephemeral");
    expect(md).toContain("Lasting for a very short time.");
    expect(md).toContain("The ephemeral glow of twilight faded.");
    expect(md).toContain("Remember: like a butterfly");
  });
});
