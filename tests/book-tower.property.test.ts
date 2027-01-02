import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  MIN_TOWER_FRACTION,
  buildBookTower,
  classifyTowerBooks,
  computeBookDimensions,
  describeTowerHeight,
  paletteForBook,
} from "@/lib/bookTower";
import type { Book, Progress } from "@/lib/types";

function makeBook(id: string, title: string, overrides?: Partial<Book>): Book {
  return {
    id,
    title,
    author: "Ursula K. Le Guin",
    file_path: `${id}/book.epub`,
    cover_path: null,
    uploaded_by: "me",
    created_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

function makeProgress(bookId: string, overrides?: Partial<Progress>): Progress {
  return {
    reader_id: "me",
    book_id: bookId,
    cfi: "epubcfi(/6/2)",
    fraction: 0.4,
    max_fraction: 0.4,
    chapter: "Chapter 3",
    finished_at: null,
    updated_at: "2026-12-10T10:00:00Z",
    ...overrides,
  };
}

describe("bookTower — classification, stacking geometry, filters & invariants", () => {
  it("counts, filters, and stacks every started/finished book without vertical overlap", () => {
    const bookArb = fc.record({
      id: fc.uuid(),
      title: fc.string({ minLength: 1, maxLength: 48 }),
      author: fc.option(fc.string({ minLength: 1, maxLength: 24 }), { nil: null }),
      file_path: fc.constant("b/book.epub"),
      cover_path: fc.constant(null),
      uploaded_by: fc.constant("me"),
      created_at: fc.constant("2026-12-01T00:00:00Z"),
    });

    fc.assert(
      fc.property(
        fc.uniqueArray(bookArb, { selector: (b) => b.id, maxLength: 24 }),
        fc.array(
          fc.record({
            idx: fc.nat(23),
            readerId: fc.constantFrom("me", "partner"),
            finished: fc.boolean(),
            day: fc.integer({ min: 1, max: 28 }),
            fraction: fc.double({ min: 0, max: 1, noNaN: true }),
          }),
          { maxLength: 40 },
        ),
        fc.constantFrom("all", "read", "reading"),
        fc.boolean(),
        fc.integer({ min: 1, max: 16 }),
        (books, rawProg, filter, tidy, maxVisible) => {
          const progressRows: Progress[] = rawProg
            .filter((r) => r.idx < books.length)
            .map((r) => {
              const iso = `2026-12-${String(r.day).padStart(2, "0")}T12:00:00Z`;
              return {
                reader_id: r.readerId,
                book_id: books[r.idx].id,
                cfi: "epubcfi(/6/2)",
                fraction: r.finished ? 1 : r.fraction,
                max_fraction: r.finished ? 1 : r.fraction,
                chapter: null,
                finished_at: r.finished ? iso : null,
                updated_at: iso,
              };
            });

          const tower = buildBookTower(books, progressRows, "me", filter, { tidy, maxVisible });

          // Total counts match read + reading
          expect(tower.totalCount).toBe(tower.readCount + tower.readingCount);

          // Active filter item count matches corresponding bucket
          const expectedFiltered =
            filter === "read"
              ? tower.readCount
              : filter === "reading"
                ? tower.readingCount
                : tower.totalCount;
          expect(tower.allFiltered.length).toBe(expectedFiltered);

          // Visible slice never exceeds maxVisible and hiddenCount accounts for the remainder
          expect(tower.visibleItems.length).toBeLessThanOrEqual(maxVisible);
          expect(tower.visibleItems.length + tower.hiddenCount).toBe(tower.allFiltered.length);

          // Every book in visibleItems stacks snugly on top of the previous book with zero overlap or gap
          let expectedY = 0;
          for (let i = 0; i < tower.visibleItems.length; i++) {
            const item = tower.visibleItems[i];
            expect(item.stackIndex).toBe(i);
            expect(item.geometry.bottomY).toBe(expectedY);
            expect(item.geometry.thickness).toBeGreaterThan(0);
            expect(item.geometry.width).toBeGreaterThan(0);
            expect(item.geometry.depth).toBeGreaterThan(0);
            expectedY += item.geometry.thickness;
          }
          expect(tower.towerHeightPx).toBe(expectedY);

          // In "all" mode, every finished book sits below every currently reading book
          if (filter === "all") {
            let sawReading = false;
            for (const item of tower.allFiltered) {
              if (item.status === "reading") sawReading = true;
              if (item.status === "read") expect(sawReading).toBe(false);
            }
          }

          // Every currently reading book on the tower has reached at least 30%
          for (const item of tower.allFiltered) {
            if (item.status === "reading") {
              expect(item.progress.fraction).toBeGreaterThanOrEqual(MIN_TOWER_FRACTION);
            }
          }

          // No duplicate books in the tower
          const ids = tower.allFiltered.map((x) => x.book.id);
          expect(new Set(ids).size).toBe(ids.length);

          // Adjacent visible books never share the exact same cloth spine color
          for (let i = 1; i < tower.visibleItems.length; i++) {
            expect(tower.visibleItems[i].palette.spine).not.toBe(
              tower.visibleItems[i - 1].palette.spine,
            );
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it("places oldest finished books at the base, filters out <30% active reads, and puts most recently updated >=30% read on top", () => {
    const b1 = makeBook("b1", "Earthsea");
    const b2 = makeBook("b2", "Left Hand of Darkness");
    const b3 = makeBook("b3", "The Dispossessed");
    const b4 = makeBook("b4", "Piranesi");
    const shallow = makeBook("b6", "Just Started");
    const unstarted = makeBook("b5", "Unread Volume");

    const progress: Progress[] = [
      makeProgress("b2", { finished_at: "2026-10-05T00:00:00Z", fraction: 1, updated_at: "2026-10-05T00:00:00Z" }),
      makeProgress("b1", { finished_at: "2026-09-01T00:00:00Z", fraction: 1, updated_at: "2026-09-01T00:00:00Z" }),
      makeProgress("b4", { finished_at: null, fraction: 0.72, updated_at: "2026-12-20T09:00:00Z" }),
      makeProgress("b3", { finished_at: null, fraction: 0.3, updated_at: "2026-12-18T09:00:00Z" }),
      // Under 30% must be excluded from the tower
      makeProgress("b6", { finished_at: null, fraction: 0.29, updated_at: "2026-12-21T09:00:00Z" }),
      // Partner's progress must be ignored for me
      makeProgress("b5", { reader_id: "partner", finished_at: "2026-12-01T00:00:00Z", fraction: 1 }),
    ];

    const tower = buildBookTower([b1, b2, b3, b4, shallow, unstarted], progress, "me", "all");
    expect(tower.readCount).toBe(2);
    expect(tower.readingCount).toBe(2);
    expect(tower.totalCount).toBe(4);
    expect(tower.visibleItems.map((x) => x.book.id)).toEqual(["b1", "b2", "b3", "b4"]);
    expect(tower.visibleItems.at(-1)?.status).toBe("reading");
  });

  it("produces deterministic palettes and tighter alignment in tidy mode", () => {
    const book = makeBook("book-42", "The Hitchhiker's Guide to the Galaxy");
    expect(paletteForBook(book)).toEqual(paletteForBook(book));

    const cozy = computeBookDimensions(book, 3, false);
    const tidy = computeBookDimensions(book, 3, true);
    expect(tidy.width).toBe(cozy.width);
    expect(tidy.depth).toBe(cozy.depth);
    expect(tidy.thickness).toBe(cozy.thickness);
    expect(Math.abs(tidy.offsetX)).toBeLessThanOrEqual(Math.abs(cozy.offsetX));
    expect(Math.abs(tidy.yaw)).toBeLessThanOrEqual(Math.abs(cozy.yaw));
  });

  it("deduplicates multiple progress rows for the same book preferring finished", () => {
    const b1 = makeBook("b1", "Dune");
    const { read, reading } = classifyTowerBooks(
      [b1],
      [
        makeProgress("b1", { finished_at: null, updated_at: "2026-12-20T00:00:00Z" }),
        makeProgress("b1", { finished_at: "2026-12-19T00:00:00Z", fraction: 1, updated_at: "2026-12-19T00:00:00Z" }),
      ],
      "me",
    );
    expect(read.length).toBe(1);
    expect(reading.length).toBe(0);
  });

  it("returns friendly height comparisons across stack sizes", () => {
    expect(describeTowerHeight(0, 0)).toContain("first book");
    expect(describeTowerHeight(1, 3)).toContain("first volume");
    expect(describeTowerHeight(4, 11)).toContain("coffee mug");
    expect(describeTowerHeight(40, 120)).toContain("library spire");
  });
});
