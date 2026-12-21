import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildTrackMarkers,
  collapseCached,
  detectMilestone,
  didCatchUpToPartner,
  formatMinutesLeft,
  isCfiInPageRange,
  isTypingTarget,
  makePageRange,
  milestoneInfo,
  moodForReaction,
  splitPageDoodles,
  updateReadingPace,
  type ReadingMilestone,
} from "@/lib/readerFun";
import { bookCSS, DEFAULT_PREFS, SPOILER_SLACK, THEMES } from "@/lib/readerStyle";
import {
  computeRitualProgress,
  countWaitingPartnerNotes,
  describeComebackHook,
  formatAbsenceGreeting,
  pickMemoryAnchor,
  RECAP_GAP_MS,
  shouldShowRecap,
  type RitualGoal,
} from "@/lib/readingRitual";
import type { PageDoodle } from "@/lib/types";

describe("readerFun — performance helpers & delightful reading moments", () => {
  it("collapseCached + makePageRange + isCfiInPageRange match page CFIs accurately and safely", () => {
    const pageCfi = "epubcfi(/6/4!/4/2,/1:0,/1:120)";
    const range = makePageRange(pageCfi);
    expect(range).not.toBeNull();
    expect(range!.start).toBe(collapseCached(pageCfi, false));
    expect(range!.end).toBe(collapseCached(pageCfi, true));

    // Inside page
    expect(isCfiInPageRange("epubcfi(/6/4!/4/2/1:45)", range)).toBe(true);
    // Before page
    expect(isCfiInPageRange("epubcfi(/6/2!/4/2/1:10)", range)).toBe(false);
    // After page
    expect(isCfiInPageRange("epubcfi(/6/4!/4/2/1:200)", range)).toBe(false);
    // Malformed CFIs never throw
    expect(isCfiInPageRange("not-a-cfi", range)).toBe(false);
    expect(makePageRange("")).toBeNull();
  });

  it("splitPageDoodles separates my strokes and partner strokes in a single pass", () => {
    const range = makePageRange("epubcfi(/6/4!/4/2,/1:0,/1:120)");
    const doodles: PageDoodle[] = [
      {
        id: "d1",
        reader_id: "me",
        book_id: "b1",
        paper_id: null,
        cfi: "epubcfi(/6/4!/4/2/1:10)",
        page: null,
        fraction: 0.2,
        strokes: [{ id: "s1", tool: "pen", color: "#2E2A1F", size: 4, points: [[0.1, 0.1], [0.2, 0.2]] }],
        updated_at: "2026-12-21T00:00:00Z",
      },
      {
        id: "d2",
        reader_id: "partner",
        book_id: "b1",
        paper_id: null,
        cfi: "epubcfi(/6/4!/4/2/1:50)",
        page: null,
        fraction: 0.2,
        strokes: [{ id: "s2", tool: "highlighter", color: "#F5CB2E", size: 6, points: [[0.3, 0.3], [0.5, 0.3]] }],
        updated_at: "2026-12-21T00:00:00Z",
      },
      {
        id: "d3",
        reader_id: "me",
        book_id: "b1",
        paper_id: null,
        cfi: "epubcfi(/6/8!/4/2/1:10)",
        page: null,
        fraction: 0.5,
        strokes: [{ id: "s3", tool: "pen", color: "#2E2A1F", size: 4, points: [[0.1, 0.1]] }],
        updated_at: "2026-12-21T00:00:00Z",
      },
    ];

    const res = splitPageDoodles(doodles, "me", range);
    expect(res.mine.map((s) => s.id)).toEqual(["s1"]);
    expect(res.partner.map((s) => s.id)).toEqual(["s2"]);
  });

  it("detectMilestone triggers only on genuine forward page turns, never on slider jumps or repeats", () => {
    const hit = new Set<ReadingMilestone>();
    expect(detectMilestone(0.245, 0.252, hit)).toBe(25);
    hit.add(25);
    expect(detectMilestone(0.245, 0.252, hit)).toBeNull();
    // Slider jump across 50% (> 0.025 delta) must NOT trigger
    expect(detectMilestone(0.3, 0.55, hit)).toBeNull();
    // Genuine forward turn across 50% triggers
    expect(detectMilestone(0.492, 0.503, hit)).toBe(50);
    // Backward turn never triggers
    expect(detectMilestone(0.76, 0.74, hit)).toBeNull();
    expect(milestoneInfo(50).title).toContain("Halfway");
  });

  it("didCatchUpToPartner triggers only when actively reading past partner's position", () => {
    expect(didCatchUpToPartner(0.41, 0.422, 0.42)).toBe(true);
    // Slider jump past partner does not trigger
    expect(didCatchUpToPartner(0.1, 0.5, 0.42)).toBe(false);
    // Already ahead does not trigger
    expect(didCatchUpToPartner(0.43, 0.44, 0.42)).toBe(false);
    // Partner at 0% or finished does not trigger
    expect(didCatchUpToPartner(0.0, 0.005, 0.004)).toBe(false);
  });

  it("buildTrackMarkers respects spoiler guard and caps marker count", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.uuid(),
            reader_id: fc.constantFrom("me", "partner"),
            fraction: fc.double({ min: 0, max: 1, noNaN: true }),
            color: fc.constantFrom("#F5CB2E", "#7CC5F0", null),
          }),
          { maxLength: 80 },
        ),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (anns, seenUpTo) => {
          const markers = buildTrackMarkers(anns, [], "me", seenUpTo, (r) => (r === "me" ? "#F5CB2E" : "#FF6F91"), 32);
          expect(markers.length).toBeLessThanOrEqual(32);
          for (const m of markers) {
            expect(m.fraction).toBeGreaterThanOrEqual(0);
            expect(m.fraction).toBeLessThanOrEqual(1);
            if (m.locked) {
              expect(m.fraction).toBeGreaterThan(seenUpTo + SPOILER_SLACK);
            }
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("updateReadingPace ignores rapid flips and idle pauses, and formatMinutesLeft formats cleanly", () => {
    expect(updateReadingPace(null, 2)).toBeNull();
    expect(updateReadingPace(null, 180)).toBeNull();
    const first = updateReadingPace(null, 25);
    expect(first).toBe(25);
    const second = updateReadingPace(first, 35);
    expect(second).toBeGreaterThan(25);
    expect(second).toBeLessThan(35);

    expect(formatMinutesLeft(0.4)).toBe("< 1m left");
    expect(formatMinutesLeft(12.2)).toBe("~12m left");
    expect(formatMinutesLeft(75)).toBe("~1h 15m left");
    expect(formatMinutesLeft(0)).toBeNull();
  });

  it("isTypingTarget blocks keyboard shortcuts in inputs and contentEditable elements", () => {
    expect(isTypingTarget({ tagName: "INPUT" } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: "TEXTAREA" } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: "BODY" } as unknown as EventTarget)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    expect(moodForReaction("💛")).toBe("love");
  });

  it("readerStyle supports Matcha theme and line spacing without changing DEFAULT_PREFS CSS", () => {
    expect(THEMES.matcha.bg).toBe("#EEF3E8");
    const matchaCss = bookCSS({ ...DEFAULT_PREFS, theme: "matcha", spacing: "airy" });
    expect(matchaCss).toContain(`color: ${THEMES.matcha.fg} !important;`);
    expect(matchaCss).toContain("line-height: 1.85;");

    const defaultCss = bookCSS(DEFAULT_PREFS);
    expect(defaultCss).toContain("line-height: 1.6;");
    expect(defaultCss).toContain("color-scheme: light;");
  });
});

describe("readingRitual — soft daily rhythm & comeback loop", () => {
  it("computeRitualProgress stays bounded in [0, 1] for any minutes or chapters", () => {
    const goalArb: fc.Arbitrary<RitualGoal> = fc.oneof(
      fc.constantFrom<5 | 10 | 15>(5, 10, 15).map((minutes): RitualGoal => ({ kind: "minutes", minutes })),
      fc.constant<RitualGoal>({ kind: "chapter" }),
    );
    fc.assert(
      fc.property(
        goalArb,
        fc.integer({ min: 0, max: 7200 }),
        fc.integer({ min: 0, max: 10 }),
        fc.constantFrom<"tonight" | "today">("tonight", "today"),
        (goal, activeSeconds, chaptersCompleted, period) => {
          const res = computeRitualProgress(goal, { activeSeconds, chaptersCompleted }, period);
          expect(res.fraction).toBeGreaterThanOrEqual(0);
          expect(res.fraction).toBeLessThanOrEqual(1);
          if (goal.kind === "chapter") {
            expect(res.done).toBe(chaptersCompleted >= 1);
          } else {
            expect(res.done).toBe(activeSeconds >= goal.minutes * 60);
          }
          expect(res.label).toContain(period);
        },
      ),
      { numRuns: 120 },
    );
  });

  it("shouldShowRecap triggers only mid-book after the absence threshold", () => {
    const now = 1_700_000_000_000;
    expect(shouldShowRecap(now - RECAP_GAP_MS, now, 0.25)).toBe(true);
    expect(shouldShowRecap(now - RECAP_GAP_MS + 1000, now, 0.25)).toBe(false);
    // Brand new or finished book never shows recap
    expect(shouldShowRecap(now - RECAP_GAP_MS * 10, now, 0.005)).toBe(false);
    expect(shouldShowRecap(now - RECAP_GAP_MS * 10, now, 0.995)).toBe(false);
    expect(shouldShowRecap(null, now, 0.5)).toBe(false);
  });

  it("countWaitingPartnerNotes only counts partner items strictly ahead of seenUpTo + slack", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            reader_id: fc.constantFrom("me", "partner"),
            fraction: fc.double({ min: 0, max: 1, noNaN: true }),
          }),
          { maxLength: 40 },
        ),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (items, seenUpTo) => {
          const res = countWaitingPartnerNotes(items, [], "me", seenUpTo, SPOILER_SLACK);
          const expected = items.filter((i) => i.reader_id !== "me" && i.fraction > seenUpTo + SPOILER_SLACK);
          expect(res.count).toBe(expected.length);
          if (expected.length === 0) {
            expect(res.nearestFraction).toBeNull();
            expect(res.nearestDelta).toBeNull();
          } else {
            const minFrac = Math.min(...expected.map((e) => e.fraction));
            expect(res.nearestFraction).toBeCloseTo(minFrac, 9);
            expect(res.nearestDelta).toBeGreaterThanOrEqual(0);
          }
        },
      ),
      { numRuns: 120 },
    );
  });

  it("pickMemoryAnchor selects the most recent own note/sticky/bookmark and ignores partner items", () => {
    const anchor = pickMemoryAnchor(
      [
        {
          reader_id: "partner",
          quote: "Partner quote",
          note: "secret",
          emoji: "💛",
          chapter: "Ch 2",
          created_at: "2026-12-21T12:00:00Z",
        },
        {
          reader_id: "me",
          quote: "A line that stayed with me.",
          note: "Reminds me of home",
          emoji: "🥹",
          chapter: "Ch 3",
          created_at: "2026-12-20T10:00:00Z",
        },
      ],
      [
        {
          reader_id: "me",
          body: "- [ ] Look up this author",
          emoji: null,
          updated_at: "2026-12-21T08:00:00Z",
        },
      ],
      [],
      "me",
    );
    expect(anchor).toEqual({ kind: "sticky", text: "Look up this author", emoji: null });
  });

  it("describeComebackHook and formatAbsenceGreeting prioritize waiting partner notes and stay warm", () => {
    const goal: RitualGoal = { kind: "minutes", minutes: 10 };
    const partnerHook = describeComebackHook({
      waitingCount: 2,
      nearestDelta: 0.02,
      gapMs: RECAP_GAP_MS * 20,
      goal,
      ritualDone: false,
      partnerName: "Maya",
    });
    expect(partnerHook.tone).toBe("partner");
    expect(partnerHook.text).toContain("Maya");

    const warm = formatAbsenceGreeting(5 * 24 * 3600 * 1000, goal);
    expect(warm).toContain("10 min");
  });
});
