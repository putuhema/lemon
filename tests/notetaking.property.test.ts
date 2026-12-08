import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  hitTestStroke,
  pointToSegmentDistSq,
  roundPoint,
  simplifyPoints,
  squigglyPath,
  strokeToSvgPath,
  strokeViewWidth,
} from "@/lib/ink";
import {
  formatNotesAsMarkdown,
  HIGHLIGHT_SWATCHES,
  resolveHighlightColor,
  resolveHighlightStyle,
  resolveStickyPalette,
  STICKY_PALETTES,
  toggleChecklistLine,
} from "@/lib/notetaking";
import type { InkPoint, InkStroke } from "@/lib/types";

const pointArb: fc.Arbitrary<InkPoint> = fc.tuple(
  fc.double({ min: 0, max: 1, noNaN: true }),
  fc.double({ min: 0, max: 1, noNaN: true }),
);

describe("Ink geometry & smoothing (src/lib/ink.ts)", () => {
  it("clamps and rounds any coordinates to [0, 1]", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -10, max: 10, noNaN: true }),
        fc.double({ min: -10, max: 10, noNaN: true }),
        (x, y) => {
          const [rx, ry] = roundPoint(x, y);
          expect(rx).toBeGreaterThanOrEqual(0);
          expect(rx).toBeLessThanOrEqual(1);
          expect(ry).toBeGreaterThanOrEqual(0);
          expect(ry).toBeLessThanOrEqual(1);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("simplifyPoints always preserves endpoints and never increases point count", () => {
    fc.assert(
      fc.property(fc.array(pointArb, { minLength: 2, maxLength: 50 }), (pts) => {
        const out = simplifyPoints(pts, 0.002);
        expect(out.length).toBeGreaterThanOrEqual(2);
        expect(out.length).toBeLessThanOrEqual(pts.length);
        expect(out[0]).toEqual(roundPoint(pts[0][0], pts[0][1]));
        expect(out[out.length - 1]).toEqual(roundPoint(pts[pts.length - 1][0], pts[pts.length - 1][1]));
      }),
      { numRuns: 100 },
    );

    const collinear: InkPoint[] = [
      [0.1, 0.1],
      [0.2, 0.2],
      [0.3, 0.3],
      [0.5, 0.5],
    ];
    expect(simplifyPoints(collinear)).toEqual([
      [0.1, 0.1],
      [0.5, 0.5],
    ]);
  });

  it("builds valid SVG paths for 0, 1, 2, and arbitrary multi-point strokes", () => {
    expect(strokeToSvgPath([], 1000, 1000)).toBe("");
    expect(strokeToSvgPath([[0.25, 0.5]], 1000, 1000)).toBe("M250 500L250 500");

    fc.assert(
      fc.property(fc.array(pointArb, { minLength: 3, maxLength: 30 }), (pts) => {
        const d = strokeToSvgPath(pts, 1000, 1294);
        expect(d.startsWith("M")).toBe(true);
        expect(d).toContain("Q");
        expect(d).toContain("L");
        expect(d).not.toContain("NaN");
      }),
      { numRuns: 100 },
    );
  });

  it("hit-tests pen and highlighter strokes accurately for the object eraser", () => {
    const pen: InkStroke = {
      id: "s1",
      tool: "pen",
      color: "#2E2A1F",
      size: 4,
      points: [
        [0.2, 0.2],
        [0.8, 0.2],
      ],
    };
    expect(hitTestStroke(pen, 0.5, 0.21, 0.025, 1)).toBe(true);
    expect(hitTestStroke(pen, 0.5, 0.6, 0.025, 1)).toBe(false);

    const hl: InkStroke = { ...pen, id: "s2", tool: "highlighter" };
    expect(hitTestStroke(hl, 0.5, 0.232, 0.025, 1)).toBe(true);
    expect(strokeViewWidth(hl)).toBeGreaterThan(strokeViewWidth(pen));
    expect(pointToSegmentDistSq(0.5, 0.2, 0.2, 0.2, 0.8, 0.2)).toBeCloseTo(0);
  });

  it("produces a valid wavy SVG squiggly path", () => {
    const d = squigglyPath(0.1, 0.2, 0.4, 0.03);
    expect(d.startsWith("M100.0 230.0")).toBe(true);
    expect(d).toContain("Q");
  });
});

describe("Notetaking helpers (src/lib/notetaking.ts)", () => {
  it("resolves highlight colors, styles, and sticky palettes safely", () => {
    expect(resolveHighlightColor(null, "#E0AD00")).toBe("#E0AD00");
    expect(resolveHighlightColor("coral", "#E0AD00")).toBe(HIGHLIGHT_SWATCHES[1].hex);
    expect(resolveHighlightColor("#123456", "#E0AD00")).toBe("#123456");

    expect(resolveHighlightStyle(undefined)).toBe("highlight");
    expect(resolveHighlightStyle("squiggly")).toBe("squiggly");
    expect(resolveHighlightStyle("invalid")).toBe("highlight");

    expect(resolveStickyPalette("sage")).toEqual(STICKY_PALETTES.sage);
    expect(resolveStickyPalette("unknown")).toEqual(STICKY_PALETTES.lemon);
  });

  it("toggling a checklist line twice is strictly an involution", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.string({ maxLength: 30 }).map((s) => `- [ ] ${s.replace(/\n/g, " ")}`),
            fc.string({ maxLength: 30 }).map((s) => `- [x] ${s.replace(/\n/g, " ")}`),
            fc.string({ maxLength: 30 }).map((s) => s.replace(/\n/g, " ")),
          ),
          { minLength: 1, maxLength: 10 },
        ),
        fc.nat({ max: 9 }),
        (lines, idx) => {
          const i = idx % lines.length;
          const body = lines.join("\n");
          const once = toggleChecklistLine(body, i);
          const twice = toggleChecklistLine(once, i);
          expect(twice).toBe(body);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("exports highlights and sticky notes to clean Markdown", () => {
    const md = formatNotesAsMarkdown({
      title: "Dune",
      subtitle: "Frank Herbert",
      highlights: [
        {
          quote: "Fear is the mind-killer.",
          note: "Classic passage",
          emoji: "🔥",
          tags: ["Key idea", "Favorite"],
          where: "Chapter 1",
          author: "Alex",
          doodle: [{ id: "1", tool: "pen", color: "#2E2A1F", size: 4, points: [[0.1, 0.1], [0.5, 0.5]] }],
        },
      ],
      stickies: [
        {
          body: "- [ ] Re-read the Gom Jabbar scene",
          emoji: "💛",
          where: "p. 12",
          author: "Sam",
        },
      ],
    });

    expect(md).toContain("# Dune");
    expect(md).toContain("_Frank Herbert_");
    expect(md).toContain("> Fear is the mind-killer.");
    expect(md).toContain("Classic passage");
    expect(md).toContain("#key-idea #favorite");
    expect(md).toContain("Includes doodle sketch (1 stroke)");
    expect(md).toContain("## Sticky Notes");
    expect(md).toContain("- [ ] Re-read the Gom Jabbar scene");
  });
});
