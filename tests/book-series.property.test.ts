import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildShelfEntries,
  computeSeriesProgress,
  extractEpubSeries,
  formatSeriesOrder,
  listExistingSeries,
  nextOrderInSeries,
  normalizeSeriesName,
  pickNextInSeries,
  sortSeriesBooks,
} from "@/lib/bookSeries";
import type { Book, Progress } from "@/lib/types";

function makeBook(overrides: Partial<Book> & { id: string; title: string }): Book {
  return {
    author: "Frank Herbert",
    file_path: `${overrides.id}/book.epub`,
    cover_path: null,
    uploaded_by: "me",
    created_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

describe("bookSeries — grouping, ordering, EPUB detection & series progress", () => {
  it("buildShelfEntries preserves every book exactly once and groups 2+ same-series books case-insensitively", () => {
    const bookArb = fc.record({
      id: fc.uuid(),
      title: fc.string({ minLength: 1, maxLength: 30 }),
      author: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: null }),
      file_path: fc.constant("b/book.epub"),
      cover_path: fc.constant(null),
      uploaded_by: fc.constant("me"),
      created_at: fc
        .integer({ min: 1, max: 28 })
        .map((d) => `2026-12-${String(d).padStart(2, "0")}T10:00:00Z`),
      series: fc.option(fc.constantFrom("Dune", "dune", "  Dune  ", "Foundation", "Three-Body"), { nil: null }),
      series_order: fc.option(fc.integer({ min: 1, max: 12 }), { nil: null }),
    });

    fc.assert(
      fc.property(fc.array(bookArb, { maxLength: 30 }), (books) => {
        const entries = buildShelfEntries(books);
        const flattenedIds: string[] = [];
        for (const e of entries) {
          if (e.kind === "series") {
            expect(e.group.books.length).toBeGreaterThanOrEqual(2);
            // Books inside a series are sorted by series_order ascending
            for (let i = 1; i < e.group.books.length; i++) {
              const prev = e.group.books[i - 1].series_order ?? Infinity;
              const cur = e.group.books[i].series_order ?? Infinity;
              expect(prev).toBeLessThanOrEqual(cur);
            }
            for (const b of e.group.books) flattenedIds.push(b.id);
          } else {
            flattenedIds.push(e.book.id);
          }
        }
        expect(flattenedIds.sort()).toEqual(books.map((b) => b.id).sort());
      }),
      { numRuns: 150 },
    );
  });

  it("sorts a Dune series in reading order and picks the right next book", () => {
    const dune3 = makeBook({ id: "d3", title: "Children of Dune", series: "Dune", series_order: 3, created_at: "2026-12-01T00:00:00Z" });
    const dune1 = makeBook({ id: "d1", title: "Dune", series: "Dune", series_order: 1, created_at: "2026-12-03T00:00:00Z" });
    const dune2 = makeBook({ id: "d2", title: "Dune Messiah", series: "dune", series_order: 2, created_at: "2026-12-02T00:00:00Z" });
    const standalone = makeBook({ id: "s1", title: "Project Hail Mary", created_at: "2026-12-04T00:00:00Z" });

    const entries = buildShelfEntries([dune3, dune1, dune2, standalone]);
    expect(entries.length).toBe(2);
    const duneEntry = entries.find((e) => e.kind === "series");
    expect(duneEntry?.kind).toBe("series");
    if (duneEntry?.kind === "series") {
      expect(duneEntry.group.books.map((b) => b.id)).toEqual(["d1", "d2", "d3"]);
    }

    const progMap = new Map<string, Progress>([
      [
        "d1",
        {
          reader_id: "me",
          book_id: "d1",
          cfi: null,
          fraction: 1,
          max_fraction: 1,
          chapter: null,
          finished_at: "2026-12-10T00:00:00Z",
          updated_at: "2026-12-10T00:00:00Z",
        },
      ],
      [
        "d2",
        {
          reader_id: "me",
          book_id: "d2",
          cfi: null,
          fraction: 0.5,
          max_fraction: 0.5,
          chapter: "Ch 4",
          finished_at: null,
          updated_at: "2026-12-12T00:00:00Z",
        },
      ],
    ]);

    const ordered = sortSeriesBooks([dune3, dune1, dune2]);
    expect(pickNextInSeries(ordered, progMap)?.id).toBe("d2");

    const stats = computeSeriesProgress(ordered, progMap);
    expect(stats.finished).toBe(1);
    expect(stats.total).toBe(3);
    expect(stats.fraction).toBeCloseTo(0.5, 5);
  });

  it("extractEpubSeries handles EPUB3 belongsTo.series object, array, string, and missing metadata", () => {
    expect(extractEpubSeries({ belongsTo: { series: { name: "Dune Chronicles", position: "2" } } })).toEqual({
      series: "Dune Chronicles",
      series_order: 2,
    });
    expect(extractEpubSeries({ belongsTo: { series: [{ name: { en: "Earthsea" }, position: 1.5 }] } })).toEqual({
      series: "Earthsea",
      series_order: 1.5,
    });
    expect(extractEpubSeries({ belongsTo: { collection: "Foundation" } })).toEqual({
      series: "Foundation",
      series_order: null,
    });
    expect(extractEpubSeries(null)).toEqual({ series: null, series_order: null });
  });

  it("nextOrderInSeries, listExistingSeries, and formatting helpers work consistently", () => {
    const books = [
      makeBook({ id: "1", title: "Dune", series: "Dune", series_order: 1 }),
      makeBook({ id: "2", title: "Dune Messiah", series: "dune", series_order: 2 }),
      makeBook({ id: "3", title: "Foundation", series: "Foundation", series_order: 1 }),
    ];
    expect(listExistingSeries(books)).toEqual(["Dune", "Foundation"]);
    expect(nextOrderInSeries(books, "Dune")).toBe(3);
    expect(nextOrderInSeries(books, "Hyperion")).toBe(1);
    expect(normalizeSeriesName("   Dune   Chronicles  ")).toBe("Dune Chronicles");
    expect(normalizeSeriesName("   ")).toBeNull();
    expect(formatSeriesOrder(2)).toBe("#2");
    expect(formatSeriesOrder(2.5)).toBe("#2.5");
    expect(formatSeriesOrder(0)).toBeNull();
  });
});
