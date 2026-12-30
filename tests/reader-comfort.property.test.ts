import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  clampFocusCenter,
  LINE_FOCUS_OPTIONS,
  lineFocusBandHeight,
  PAGE_TRANSITIONS,
  resolveInitialPrefs,
  type LineFocusSize,
  type LineSpacing,
} from "@/lib/readerStyle";
import { resolvePageSwipe } from "@/lib/swipe";

describe("reader page transitions & line focus", () => {
  it("exposes slide, fade, and none transitions", () => {
    const ids = PAGE_TRANSITIONS.map((t) => t.id);
    expect(ids).toEqual(["slide", "fade", "none"]);
  });

  it("exposes off, 1, 3, and 5 line focus options in increasing order", () => {
    expect(LINE_FOCUS_OPTIONS.map((o) => o.id)).toEqual(["off", "1", "3", "5"]);
    expect(LINE_FOCUS_OPTIONS.map((o) => o.lines)).toEqual([0, 1, 3, 5]);
  });

  it("lineFocusBandHeight is 0 when off and strictly increases with line count, font size, and spacing", () => {
    expect(lineFocusBandHeight("off", 100, "normal")).toBe(0);
    expect(lineFocusBandHeight(undefined, 100, "normal")).toBe(0);

    fc.assert(
      fc.property(
        fc.integer({ min: 70, max: 180 }),
        fc.constantFrom<LineSpacing>("snug", "normal", "airy"),
        (fontSizePct, spacing) => {
          const h1 = lineFocusBandHeight("1", fontSizePct, spacing);
          const h3 = lineFocusBandHeight("3", fontSizePct, spacing);
          const h5 = lineFocusBandHeight("5", fontSizePct, spacing);
          expect(h1).toBeGreaterThan(0);
          expect(h3).toBeGreaterThan(h1);
          expect(h5).toBeGreaterThan(h3);
        },
      ),
    );

    const sizes: LineFocusSize[] = ["1", "3", "5"];
    for (const s of sizes) {
      expect(lineFocusBandHeight(s, 100, "airy")).toBeGreaterThan(lineFocusBandHeight(s, 100, "normal"));
      expect(lineFocusBandHeight(s, 100, "normal")).toBeGreaterThan(lineFocusBandHeight(s, 100, "snug"));
    }
  });

  it("clampFocusCenter keeps the band safely within [0.14, 0.86] for any number", () => {
    fc.assert(
      fc.property(fc.double({ min: -10, max: 10, noNaN: true }), (ratio) => {
        const clamped = clampFocusCenter(ratio);
        expect(clamped).toBeGreaterThanOrEqual(0.14);
        expect(clamped).toBeLessThanOrEqual(0.86);
      }),
    );
    expect(clampFocusCenter(Number.NaN)).toBe(0.42);
    expect(clampFocusCenter(Number.POSITIVE_INFINITY)).toBe(0.42);
  });

  it("resolveInitialPrefs preserves saved transition and lineFocus settings, falling back unknown transitions to slide", () => {
    const saved = JSON.stringify({ theme: "sepia", size: 120, font: "serif", transition: "fade", lineFocus: "3" });
    const resolved = resolveInitialPrefs(saved, false);
    expect(resolved.transition).toBe("fade");
    expect(resolved.lineFocus).toBe("3");

    const legacy = resolveInitialPrefs(JSON.stringify({ transition: "curl" }), false);
    expect(legacy.transition).toBe("slide");
  });

  it("resolvePageSwipe detects horizontal swipes and flicks while rejecting edge gestures and vertical scrolls", () => {
    // Swipe left -> next page
    expect(
      resolvePageSwipe({ startX: 260, startY: 300, endX: 190, endY: 308, dt: 180, viewportWidth: 390 }),
    ).toBe("next");
    // Swipe right -> previous page
    expect(
      resolvePageSwipe({ startX: 120, startY: 300, endX: 190, endY: 295, dt: 200, viewportWidth: 390 }),
    ).toBe("prev");
    // Quick short flick
    expect(
      resolvePageSwipe({ startX: 220, startY: 300, endX: 190, endY: 302, dt: 120, viewportWidth: 390 }),
    ).toBe("next");
    // Edge swipe reserved for browser navigation
    expect(
      resolvePageSwipe({ startX: 10, startY: 300, endX: 120, endY: 300, dt: 150, viewportWidth: 390 }),
    ).toBeNull();
    // Mostly vertical scroll
    expect(
      resolvePageSwipe({ startX: 200, startY: 300, endX: 150, endY: 180, dt: 200, viewportWidth: 390 }),
    ).toBeNull();
    // Too slow
    expect(
      resolvePageSwipe({ startX: 260, startY: 300, endX: 160, endY: 300, dt: 900, viewportWidth: 390 }),
    ).toBeNull();
  });
});
