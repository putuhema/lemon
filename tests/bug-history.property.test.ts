import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import vm from "node:vm";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { BASE_PITCH, BASE_YAW } from "open-bot-avatar";

import { pickLatestPresence } from "@/lib/lemon";
import { applyTheme, resolveDark, THEME_BAR, THEME_SCRIPT, type ThemePref } from "@/lib/theme";
import {
  applyReaderChromeBg,
  bookCSS,
  DEFAULT_PREFS,
  nextPaperSelection,
  optionOutlineShadow,
  resetPaperOverlays,
  resolveInitialPrefs,
  SPOILER_SLACK,
  THEMES,
  visibleAnnotations,
  visibleAnnotationsKey,
  type FontChoice,
  type Prefs,
  type ThemeName,
} from "@/lib/readerStyle";
import { loadBookFile } from "@/lib/bookCache";
import { stepConfirm } from "@/components/ConfirmButton";
import { cleanArticleHtml, isPdf, isPrivateIp, withoutSiteSuffix } from "@/lib/importer";
import {
  resolveSwipeTab,
  SWIPE_DIRECTION_RATIO,
  SWIPE_EDGE_PX,
  SWIPE_MAX_MS,
  SWIPE_MIN_DX,
  type ReadingTab,
} from "@/lib/swipe";
import {
  buildBotOptions,
  BUSY,
  FACE_FRONT,
  FRONT,
  isLiveBot,
  LIVE_FROM,
  routine,
  type BotMood,
} from "@/components/BotHead";

const ROOT = resolve(__dirname, "..");

const themePrefArb = fc.constantFrom<ThemePref>("system", "light", "dark");
const themeNameArb = fc.constantFrom<ThemeName>("paper", "sepia", "night");
const fontChoiceArb = fc.constantFrom<FontChoice>("book", "serif", "sans");
const botMoodArb = fc.constantFrom<BotMood>("idle", "reading", "happy", "waiting", "love", "sleepy");
const readingTabArb = fc.constantFrom<ReadingTab>("books", "journals");

// ---------------------------------------------------------------------------
// 1. Commit 24db1b7: Fix partner's live book sometimes missing after a reconnect
// ---------------------------------------------------------------------------
describe("24db1b7 — Partner live presence after reconnect (pickLatestPresence)", () => {
  const entryArb = fc.record({
    bookId: fc.option(fc.string({ minLength: 1, maxLength: 32 }), { nil: null }),
    following: fc.boolean(),
    at: fc.option(fc.integer({ min: 0, max: 2_000_000_000_000 }), { nil: undefined }),
  });

  it("always selects the entry with the maximum `at ?? 0` timestamp and never mutates input", () => {
    fc.assert(
      fc.property(fc.array(entryArb, { minLength: 1, maxLength: 20 }), (entries) => {
        const snapshot = entries.map((e) => ({ ...e }));
        const picked = pickLatestPresence(entries);

        // Input array must not be mutated (sort must copy)
        expect(entries).toEqual(snapshot);
        expect(picked).not.toBeNull();

        const maxAt = Math.max(...entries.map((e) => e.at ?? 0));
        const matchingMax = entries.filter((e) => (e.at ?? 0) === maxAt);
        expect(
          matchingMax.some(
            (e) => (e.bookId ?? null) === picked!.bookId && !!e.following === picked!.following,
          ),
        ).toBe(true);
      }),
      { numRuns: 150 },
    );
  });

  it("is permutation-invariant when timestamps are distinct (stale reconnect entries never win)", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 1_000_000_000 }), { minLength: 2, maxLength: 15 }),
        fc.array(fc.option(fc.string({ minLength: 1, maxLength: 16 }), { nil: null }), {
          minLength: 15,
          maxLength: 15,
        }),
        fc.array(fc.boolean(), { minLength: 15, maxLength: 15 }),
        (timestamps, bookIds, followings) => {
          const entries = timestamps.map((at, i) => ({
            bookId: bookIds[i],
            following: followings[i],
            at,
          }));
          const reversed = [...entries].reverse();
          const rotated = [...entries.slice(1), entries[0]];

          const a = pickLatestPresence(entries);
          const b = pickLatestPresence(reversed);
          const c = pickLatestPresence(rotated);

          expect(a).toEqual(b);
          expect(a).toEqual(c);

          // Specifically: a newer entry with a live bookId is never overwritten by an older null-bookId entry
          const newest = entries.reduce((best, cur) => (cur.at > best.at ? cur : best));
          expect(a).toEqual({ bookId: newest.bookId ?? null, following: !!newest.following });
        },
      ),
      { numRuns: 150 },
    );
  });

  it("returns null for empty or undefined presence lists", () => {
    expect(pickLatestPresence(undefined)).toBeNull();
    expect(pickLatestPresence([])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2. Commit 62c45ac: Dark mode, no flash, reader white-page fix, clipped
//    outline fix, and two-tap delete confirmation
// ---------------------------------------------------------------------------
describe("62c45ac — Dark mode, reader transparency, inset outlines, confirm delete", () => {
  it("resolveDark and THEME_SCRIPT agree with applyTheme for every (pref, systemDark) pair", () => {
    fc.assert(
      fc.property(
        fc.option(themePrefArb, { nil: null }),
        fc.boolean(),
        (storedPref, systemDark) => {
          const effectivePref: ThemePref = storedPref ?? "system";
          const expectedDark = resolveDark(effectivePref, systemDark);
          const expectedBar = expectedDark ? THEME_BAR.dark : THEME_BAR.light;

          // Verify resolveDark truth table
          if (effectivePref === "dark") expect(expectedDark).toBe(true);
          if (effectivePref === "light") expect(expectedDark).toBe(false);
          if (effectivePref === "system") expect(expectedDark).toBe(systemDark);

          // Simulate DOM and execute the real inline THEME_SCRIPT before paint
          const classes = new Set<string>();
          let metaContent = THEME_BAR.light as string;
          const domListeners: Array<() => void> = [];
          const fakeDoc = {
            documentElement: {
              classList: {
                add: (c: string) => classes.add(c),
                toggle: (c: string, force?: boolean) => (force ? classes.add(c) : classes.delete(c)),
                contains: (c: string) => classes.has(c),
              },
            },
            querySelector: (sel: string) =>
              sel === 'meta[name="theme-color"]'
                ? { setAttribute: (_: string, v: string) => (metaContent = v) }
                : null,
            addEventListener: (_ev: string, fn: () => void) => domListeners.push(fn),
          };
          const fakeStorage = {
            getItem: (k: string) => (k === "lemon-theme" ? storedPref : null),
          };
          const fakeMatchMedia = () => ({ matches: systemDark });

          vm.runInNewContext(THEME_SCRIPT, {
            localStorage: fakeStorage,
            matchMedia: fakeMatchMedia,
            document: fakeDoc,
          });
          // Dark class is applied synchronously before first paint (no flash!)
          expect(classes.has("dark")).toBe(expectedDark);
          for (const fn of domListeners) fn();
          expect(metaContent).toBe(expectedBar);

          // Now run applyTheme on a fresh fake global DOM and verify identical result
          const classes2 = new Set<string>();
          let metaContent2 = THEME_BAR.light as string;
          vi.stubGlobal("document", {
            documentElement: {
              classList: {
                toggle: (c: string, force?: boolean) => (force ? classes2.add(c) : classes2.delete(c)),
                contains: (c: string) => classes2.has(c),
              },
            },
            querySelector: (sel: string) =>
              sel === 'meta[name="theme-color"]'
                ? { setAttribute: (_: string, v: string) => (metaContent2 = v) }
                : null,
          });
          vi.stubGlobal("matchMedia", fakeMatchMedia);
          vi.stubGlobal("localStorage", fakeStorage);
          try {
            applyTheme();
            expect(classes2.has("dark")).toBe(expectedDark);
            expect(metaContent2).toBe(expectedBar);
          } finally {
            vi.unstubAllGlobals();
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("resolveInitialPrefs starts reader in Night when app is dark and no prefs saved; saved prefs always win", () => {
    fc.assert(
      fc.property(
        fc.option(
          fc.record({
            theme: themeNameArb,
            size: fc.integer({ min: 70, max: 180 }),
            font: fontChoiceArb,
          }),
          { nil: null },
        ),
        fc.boolean(),
        (saved, appIsDark) => {
          const prefs = resolveInitialPrefs(saved ? JSON.stringify(saved) : null, appIsDark);
          if (saved) {
            expect(prefs).toEqual(saved);
          } else if (appIsDark) {
            expect(prefs).toEqual({ ...DEFAULT_PREFS, theme: "night" });
          } else {
            expect(prefs).toEqual(DEFAULT_PREFS);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("bookCSS always keeps color-scheme: light and transparent backgrounds so dark mode never turns pages white", () => {
    fc.assert(
      fc.property(
        fc.record<Prefs>({
          theme: themeNameArb,
          size: fc.integer({ min: 70, max: 180 }),
          font: fontChoiceArb,
        }),
        (prefs) => {
          const css = bookCSS(prefs);
          expect(css).toContain("color-scheme: light;");
          expect(css).toContain("background: transparent !important;");
          expect(css).toContain(`font-size: ${prefs.size}% !important;`);
          expect(css).toContain(`color: ${THEMES[prefs.theme].fg} !important;`);
          if (prefs.theme === "night") {
            expect(css).toContain("body * { color: inherit !important; background-color: transparent !important;");
          }
        },
      ),
      { numRuns: 100 },
    );

    // Also verify the EPUB host container in read/page.tsx retains colorScheme: "light"
    const readSrc = readFileSync(join(ROOT, "src/app/read/page.tsx"), "utf8");
    expect(readSrc).toMatch(/ref=\{hostRef\}[\s\S]{0,400}colorScheme:\s*"light"/);
  });

  it("optionOutlineShadow always uses inset shadows so Text sheet outlines are never clipped", () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (selected, unselectedBorder) => {
        const shadow = optionOutlineShadow(selected, unselectedBorder);
        if (selected) {
          expect(shadow).toBeDefined();
          expect(shadow!.startsWith("inset ")).toBe(true);
        } else if (unselectedBorder) {
          expect(shadow).toBeDefined();
          expect(shadow!.startsWith("inset ")).toBe(true);
        } else {
          expect(shadow).toBeUndefined();
        }
      }),
      { numRuns: 100 },
    );
  });

  it("ConfirmButton state machine (stepConfirm) never confirms on a single tap and always disarms on timeout", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom<"tap" | "timeout">("tap", "timeout"), { minLength: 1, maxLength: 40 }),
        (events) => {
          let armed = false;
          for (let i = 0; i < events.length; i++) {
            const ev = events[i];
            const prevArmed = armed;
            const res = stepConfirm(armed, ev);
            armed = res.armed;

            if (ev === "timeout") {
              expect(res.armed).toBe(false);
              expect(res.confirmed).toBe(false);
            } else if (!prevArmed) {
              // First tap from disarmed state MUST only arm, never confirm
              expect(res.armed).toBe(true);
              expect(res.confirmed).toBe(false);
            } else {
              // Second tap while armed MUST confirm and immediately disarm
              expect(res.armed).toBe(false);
              expect(res.confirmed).toBe(true);
            }
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Commit be25fcb: Open books faster & stop redrawing highlights on page turn
// ---------------------------------------------------------------------------
describe("be25fcb — Stable highlight redraw key & cache-first book loading", () => {
  const annArb = fc.record({
    id: fc.uuid(),
    cfi: fc.string({ minLength: 5, maxLength: 30 }).map((s) => `epubcfi(/6/2!${s.replace(/,/g, "")})`),
    reader_id: fc.constantFrom("me", "partner"),
    fraction: fc.double({ min: 0, max: 1, noNaN: true }),
  });

  it("visibleAnnotationsKey is invariant across page turns that do not cross any partner unlock threshold", () => {
    fc.assert(
      fc.property(
        fc.array(annArb, { minLength: 0, maxLength: 30 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (anns, f1, f2) => {
          const lo = Math.min(f1, f2);
          const hi = Math.max(f1, f2);

          // Check whether any partner annotation unlocks strictly between lo and hi
          const crossed = anns.some(
            (a) => a.reader_id !== "me" && a.fraction > lo + SPOILER_SLACK && a.fraction <= hi + SPOILER_SLACK,
          );

          const v1 = visibleAnnotations(anns, "me", lo, SPOILER_SLACK);
          const v2 = visibleAnnotations(anns, "me", hi, SPOILER_SLACK);
          const k1 = visibleAnnotationsKey(v1);
          const k2 = visibleAnnotationsKey(v2);

          if (!crossed) {
            expect(k1).toBe(k2);
          } else {
            expect(k1).not.toBe(k2);
            expect(v2.length).toBeGreaterThan(v1.length);
          }

          // Spoiler guard: partner notes beyond seenUpTo + slack are NEVER visible; own notes ALWAYS visible
          for (const a of v1) {
            expect(a.reader_id === "me" || a.fraction <= lo + SPOILER_SLACK).toBe(true);
          }
          const myCount = anns.filter((a) => a.reader_id === "me").length;
          expect(v1.filter((a) => a.reader_id === "me").length).toBe(myCount);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("loadBookFile resolves immediately from pre-started cached blob without hitting network", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uuid(),
        fc.string({ minLength: 1, maxLength: 24 }).map((s) => `books/${s.replace(/\//g, "_")}.epub`),
        fc.uint8Array({ minLength: 1, maxLength: 256 }),
        async (bookId, path, bytes) => {
          const blob = new Blob([bytes]);
          const file = await loadBookFile(bookId, path, Promise.resolve(blob));
          expect(file.name).toBe(path.split("/").pop());
          expect(file.size).toBe(bytes.byteLength);
        },
      ),
      { numRuns: 60 },
    );
  });
});

// ---------------------------------------------------------------------------
// 4. Commit afc293c: Keep the reader's bottom bar dark on Android
// ---------------------------------------------------------------------------
describe("afc293c — Reader chrome background sync and cleanup (applyReaderChromeBg)", () => {
  it("paints html, body, and theme-color meta with theme.bg and always restores on cleanup", () => {
    fc.assert(
      fc.property(
        fc.array(themeNameArb, { minLength: 1, maxLength: 10 }),
        fc.boolean(),
        (themeSeq, appIsDark) => {
          let metaContent = "";
          const rootStyle = { backgroundColor: "" };
          const bodyStyle = { backgroundColor: "" };
          const fakeDoc = {
            documentElement: {
              style: rootStyle,
              classList: { contains: (c: string) => c === "dark" && appIsDark },
            },
            body: { style: bodyStyle },
            querySelector: (sel: string) =>
              sel === 'meta[name="theme-color"]'
                ? { setAttribute: (_: string, v: string) => (metaContent = v) }
                : null,
          } as unknown as Document;

          vi.stubGlobal("document", fakeDoc);
          try {
            let cleanup: (() => void) | null = null;
            for (const t of themeSeq) {
              cleanup?.();
              cleanup = applyReaderChromeBg(THEMES[t].bg, fakeDoc);
              expect(rootStyle.backgroundColor).toBe(THEMES[t].bg);
              expect(bodyStyle.backgroundColor).toBe(THEMES[t].bg);
              expect(metaContent).toBe(THEMES[t].bg);
            }
            cleanup?.();
            expect(rootStyle.backgroundColor).toBe("");
            expect(bodyStyle.backgroundColor).toBe("");
            expect(metaContent).toBe(appIsDark ? THEME_BAR.dark : THEME_BAR.light);
          } finally {
            vi.unstubAllGlobals();
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// 5. Commit 448cdd5: Stop double splash on Android & fit loading screens to dark mode
// ---------------------------------------------------------------------------
describe("448cdd5 — No double splash on Android & transparent dark-mode LemonMark", () => {
  it("LemonMark has no opaque background rect and splash-mark delays fade-in across all loading screens", () => {
    const markSrc = readFileSync(join(ROOT, "src/components/LemonMark.tsx"), "utf8");
    expect(markSrc).toContain("<svg");
    expect(markSrc).not.toMatch(/<rect\b/i);

    const css = readFileSync(join(ROOT, "src/app/globals.css"), "utf8");
    const splashRule = css.match(/\.splash-mark\s*\{([^}]+)\}/);
    expect(splashRule).not.toBeNull();
    // Must delay appearance (>0ms) with `both` fill-mode so Android doesn't flash a second splash
    expect(splashRule![1]).toMatch(/animation:\s*fade-in\s+\d+ms\s+ease-out\s+[1-9]\d*ms\s+both/);

    // No loading screen uses the opaque-square /icons/icon-192.png anymore
    for (const rel of ["src/components/Gate.tsx", "src/app/read/page.tsx", "src/app/paper/page.tsx"]) {
      const src = readFileSync(join(ROOT, rel), "utf8");
      expect(src).not.toContain("/icons/icon-192.png");
      expect(src).toContain("LemonMark");
    }
  });
});

// ---------------------------------------------------------------------------
// 6. Commit d2b1c6b: Move the highlight bar back to the bottom on Android
// ---------------------------------------------------------------------------
describe("d2b1c6b — Selection action bar always stays at the bottom on every device", () => {
  it("reader selection bar has no Android UA branching or top drop-in placement", () => {
    const readSrc = readFileSync(join(ROOT, "src/app/read/page.tsx"), "utf8");
    const css = readFileSync(join(ROOT, "src/app/globals.css"), "utf8");

    expect(readSrc).not.toMatch(/onAndroid|\/Android\/i/);
    expect(readSrc).not.toContain("drop-in");
    expect(css).not.toContain(".drop-in");

    // Selection actions block anchors to bottom safe area with sheet-in
    const selBlock = readSrc.match(/\{\/\*\s*Selection actions\s*\*\/\}[\s\S]{0,500}/);
    expect(selBlock).not.toBeNull();
    expect(selBlock![0]).toContain("sheet-in");
    expect(selBlock![0]).toContain('bottom: "calc(env(safe-area-inset-bottom) + 12px)"');
  });
});

// ---------------------------------------------------------------------------
// 7. Commit d3481da: Smooth 120Hz GPU page turns (scripts/patch-foliate.mjs)
// ---------------------------------------------------------------------------
describe("d3481da — Foliate GPU page-turn patch idempotency and slide/stopSlide math", () => {
  const ANCHOR_LERP = "const lerp = (min, max, x) => x * (max - min) + min";
  const ANCHOR_ANIMATE = `if ((reason === 'snap' || smooth) && this.hasAttribute('animated')) return animate(
            this.containerPosition, offset, 300, easeOutQuad,
            x => this.containerPosition = x,
        ).then(() => {`;
  const ANCHOR_TOUCH = `#onTouchStart(e) {
        const touch = e.changedTouches[0]`;

  it("patch-foliate.mjs is strictly idempotent across k >= 1 runs on any valid paginator source", () => {
    const patchScript = join(ROOT, "scripts/patch-foliate.mjs");
    const dir = mkdtempSync(join(tmpdir(), "lemon-patch-test-"));
    try {
      fc.assert(
        fc.property(
          fc.string({ maxLength: 60 }).map((s) => s.replace(/\/\*|\*\//g, "")),
          fc.string({ maxLength: 60 }).map((s) => s.replace(/\/\*|\*\//g, "")),
          fc.integer({ min: 2, max: 4 }),
          (prefix, suffix, runs) => {
            const file = join(dir, "paginator.js");
            const original = `// ${prefix}\n${ANCHOR_LERP}\n${ANCHOR_ANIMATE}\n}\n${ANCHOR_TOUCH}\n// ${suffix}\n`;
            writeFileSync(file, original, "utf8");

            execFileSync(process.execPath, [patchScript, file]);
            const afterFirst = readFileSync(file, "utf8");
            expect(afterFirst).toContain("/* lemon: gpu page slide */");
            expect(afterFirst).toContain("const slide =");
            expect(afterFirst).toContain("const stopSlide =");
            expect(afterFirst).not.toContain("return animate(");

            for (let i = 1; i < runs; i++) {
              execFileSync(process.execPath, [patchScript, file]);
              expect(readFileSync(file, "utf8")).toBe(afterFirst);
            }
          },
        ),
        { numRuns: 20 },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("injected slide and stopSlide preserve exact scroll geometry for arbitrary scroll positions and mid-turn catches", async () => {
    // Extract the actual slide & stopSlide implementations directly from scripts/patch-foliate.mjs
    const patchSrc = readFileSync(join(ROOT, "scripts/patch-foliate.mjs"), "utf8");
    const match = patchSrc.match(/const slide = [\s\S]*?const lerp =/);
    expect(match).not.toBeNull();
    const helpersCode = match![0].replace(/const lerp =$/, "").replace(/\\\$/g, "$").replace(/\\`/g, "`");

    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<"scrollLeft" | "scrollTop">("scrollLeft", "scrollTop"),
        fc.integer({ min: 0, max: 50000 }),
        fc.integer({ min: 0, max: 50000 }),
        fc.integer({ min: -2000, max: 2000 }),
        async (prop, from, to, midTransformOffset) => {
          const axis = prop === "scrollLeft" ? "X" : "Y";
          let animatedKeyframes: Array<{ transform: string }> | null = null;
          let cancelledCount = 0;

          const container: Record<string, number> = { [prop]: from };
          const fakeAnim = {
            finished: Promise.resolve(),
            cancel: () => {
              cancelledCount++;
            },
          };
          const el = {
            animate: (kf: Array<{ transform: string }>) => {
              animatedKeyframes = kf;
              return fakeAnim;
            },
            getAnimations: () => (animatedKeyframes ? [fakeAnim] : []),
          };

          const ctx = vm.createContext({
            DOMMatrix: class {
              m41: number;
              m42: number;
              constructor() {
                this.m41 = prop === "scrollLeft" ? midTransformOffset : 0;
                this.m42 = prop === "scrollTop" ? midTransformOffset : 0;
              }
            },
            getComputedStyle: () => ({ transform: "matrix(1, 0, 0, 1, 0, 0)" }),
          });
          const { slide, stopSlide } = vm.runInContext(
            `(function(){ ${helpersCode}; return { slide, stopSlide }; })()`,
            ctx,
          );

          await slide(container, el, prop, to, 300);
          expect(container[prop]).toBe(to);

          const delta = to - from;
          if (delta === 0) {
            expect(animatedKeyframes).toBeNull();
          } else {
            expect(animatedKeyframes).toEqual([
              { transform: `translate${axis}(${delta}px)` },
              { transform: "none" },
            ]);
            // Mid-turn finger catch cancels animation and adjusts scroll by -t
            stopSlide(container, el, prop);
            expect(cancelledCount).toBe(1);
            expect(container[prop]).toBe(to - midTransformOffset);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});

// ---------------------------------------------------------------------------
// 8. Commit af24c62: Hidden-page highlight reset + Journals SSRF & XSS guards
// ---------------------------------------------------------------------------
describe("af24c62 — Hidden reader overlay reset, SSRF private-IP blocking, and article sanitization", () => {
  it("resetPaperOverlays clears all ephemeral state and nextPaperSelection preserves selection only while composer is open", () => {
    const selArb = fc.option(fc.record({ quote: fc.string(), page: fc.integer({ min: 1, max: 500 }) }), {
      nil: null,
    });
    fc.assert(
      fc.property(selArb, selArb, fc.boolean(), (current, incoming, composerOpen) => {
        const clean = resetPaperOverlays();
        expect(clean).toEqual({
          selection: null,
          composer: false,
          openIds: null,
          notesOpen: false,
          cardFor: null,
        });

        const next = nextPaperSelection(current, incoming, composerOpen);
        expect(next).toEqual(composerOpen ? current : incoming);
      }),
      { numRuns: 100 },
    );
  });

  it("isPrivateIp blocks EVERY private, loopback, link-local, CGNAT, multicast, ULA, and IPv4-mapped IPv6 address", () => {
    const octet = fc.integer({ min: 0, max: 255 });
    const privateV4Arb = fc.oneof(
      fc.tuple(octet, octet, octet).map(([b, c, d]) => `0.${b}.${c}.${d}`),
      fc.tuple(octet, octet, octet).map(([b, c, d]) => `10.${b}.${c}.${d}`),
      fc.tuple(octet, octet, octet).map(([b, c, d]) => `127.${b}.${c}.${d}`),
      fc.tuple(fc.integer({ min: 64, max: 127 }), octet, octet).map(([b, c, d]) => `100.${b}.${c}.${d}`),
      fc.tuple(octet, octet).map(([c, d]) => `169.254.${c}.${d}`),
      fc.tuple(fc.integer({ min: 16, max: 31 }), octet, octet).map(([b, c, d]) => `172.${b}.${c}.${d}`),
      fc.tuple(octet, octet).map(([c, d]) => `192.168.${c}.${d}`),
      fc.tuple(fc.integer({ min: 224, max: 255 }), octet, octet, octet).map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`),
    );
    const hex4 = fc.stringMatching(/^[0-9a-f]{1,4}$/);
    const privateV6Arb = fc.oneof(
      fc.constant("::1"),
      fc.constant("::"),
      hex4.map((h) => `fc00::${h}`),
      hex4.map((h) => `fd12::${h}`),
      hex4.map((h) => `fe80::${h}`),
      privateV4Arb.map((v4) => `::ffff:${v4}`),
    );

    fc.assert(
      fc.property(fc.oneof(privateV4Arb, privateV6Arb), (ip) => {
        expect(isPrivateIp(ip)).toBe(true);
      }),
      { numRuns: 200 },
    );

    // Public IPv4 addresses outside all reserved ranges must be allowed
    const publicFirstOctet = fc
      .integer({ min: 1, max: 223 })
      .filter((a) => a !== 10 && a !== 127 && a !== 100 && a !== 169 && a !== 172 && a !== 192);
    fc.assert(
      fc.property(publicFirstOctet, octet, octet, octet, (a, b, c, d) => {
        expect(isPrivateIp(`${a}.${b}.${c}.${d}`)).toBe(false);
      }),
      { numRuns: 150 },
    );
  });

  it("cleanArticleHtml strips dangerous tags/schemes and hardens every surviving link", () => {
    const base = new URL("https://journal.example.com/articles/1");
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 60 }).filter((s) => /[a-zA-Z0-9]/.test(s)),
        fc.string({ maxLength: 40 }),
        fc.constantFrom("javascript:alert(1)", "data:text/html,hi", "/rel/path", "https://safe.example/doc"),
        (bodyText, payload, href) => {
          const dirty = `
            <p onclick="evil()">${bodyText}</p>
            <script>${payload}</script>
            <iframe src="https://evil.example"></iframe>
            <a href="${href}" onmouseover="steal()">link</a>
            <img src="javascript:evil()" onerror="bad()" />
          `;
          const clean = cleanArticleHtml(dirty, base);
          expect(clean.toLowerCase()).not.toContain("<script");
          expect(clean.toLowerCase()).not.toContain("<iframe");
          expect(clean.toLowerCase()).not.toContain("javascript:");
          expect(clean.toLowerCase()).not.toContain("onclick=");
          expect(clean.toLowerCase()).not.toContain("onmouseover=");
          expect(clean.toLowerCase()).not.toContain("onerror=");

          if (clean.includes("<a ")) {
            expect(clean).toContain('target="_blank"');
            expect(clean).toContain('rel="noopener noreferrer"');
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("isPdf detects PDF magic header or content-type and withoutSiteSuffix strips matching site suffix", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 32 }), (tail) => {
        const withMagic = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, ...tail]); // %PDF-
        expect(isPdf(withMagic, "application/octet-stream")).toBe(true);
        expect(isPdf(new Uint8Array([0x25, 0x50, 0x44, 0x46, ...tail]), "application/pdf")).toBe(true);
        // INV-IMP-4: spoofed content-type without %PDF magic must be rejected
        expect(isPdf(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c]), "application/pdf")).toBe(false);
      }),
      { numRuns: 50 },
    );

    const safeTitle = fc
      .stringMatching(/^[A-Za-z][A-Za-z0-9 ]{2,25}$/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    fc.assert(
      fc.property(safeTitle, fc.constantFrom(" - ", " | ", " — "), (title, sep) => {
        const url = new URL("https://en.wikipedia.org/wiki/Lemon");
        expect(withoutSiteSuffix(`${title}${sep}Wikipedia`, url, "Wikipedia")).toBe(title);
      }),
      { numRuns: 80 },
    );
  });
});

// ---------------------------------------------------------------------------
// 9. Commit 7a0ef76 (+ 149d5fb): Stop bottom nav shifting when sliding to Journals
// ---------------------------------------------------------------------------
describe("7a0ef76 — Reading page overflow-x-clip & edge-safe horizontal swipe", () => {
  it("Reading page <main> always applies overflow-x-clip so sliding shelves never shift the bottom nav", () => {
    const readingSrc = readFileSync(join(ROOT, "src/app/reading/page.tsx"), "utf8");
    const mainTag = readingSrc.match(/<main[^>]*>/);
    expect(mainTag).not.toBeNull();
    expect(mainTag![0]).toContain("overflow-x-clip");
  });

  it("resolveSwipeTab ignores edge swipes, slow/short/vertical gestures, and same-tab swipes", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 320, max: 1440 }),
        fc.integer({ min: 0, max: 1440 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: -500, max: 500 }),
        fc.integer({ min: -500, max: 500 }),
        fc.integer({ min: 0, max: 1500 }),
        readingTabArb,
        (viewportWidth, rawStartX, startY, dx, dy, dt, currentTab) => {
          const startX = Math.min(rawStartX, viewportWidth);
          const result = resolveSwipeTab({
            startX,
            startY,
            endX: startX + dx,
            endY: startY + dy,
            dt,
            viewportWidth,
            currentTab,
          });

          const onEdge = startX < SWIPE_EDGE_PX || startX > viewportWidth - SWIPE_EDGE_PX;
          const invalidMotion =
            dt >= SWIPE_MAX_MS ||
            Math.abs(dx) < SWIPE_MIN_DX ||
            Math.abs(dx) < Math.abs(dy) * SWIPE_DIRECTION_RATIO;
          const desired: ReadingTab = dx < 0 ? "journals" : "books";

          if (onEdge || invalidMotion || desired === currentTab) {
            expect(result).toBeNull();
          } else {
            expect(result).toBe(desired);
            expect(result).not.toBe(currentTab);
          }
        },
      ),
      { numRuns: 250 },
    );
  });
});

// ---------------------------------------------------------------------------
// 10. Commit 7308e85: Lemon bots face you on phones & act out moods
// ---------------------------------------------------------------------------
describe("7308e85 — BotHead faces forward on phones, respects reduced motion, and runs valid mood routines", () => {
  it("buildBotOptions never stares top-left on touch screens and always turns body forward when still or reduced-motion", () => {
    fc.assert(
      fc.property(
        botMoodArb,
        fc.integer({ min: 12, max: 160 }),
        fc.stringMatching(/^[0-9a-f]{6}$/).map((h) => `#${h}`),
        fc.option(fc.string({ maxLength: 20 }), { nil: undefined }),
        fc.boolean(),
        fc.boolean(),
        (mood, size, color, label, hover, reducedMotion) => {
          const opts = buildBotOptions({ color, mood, size, label, hover, reducedMotion });
          const live = isLiveBot(size, mood);

          // Busy moods are ALWAYS live regardless of size
          if (BUSY.includes(mood)) {
            expect(live).toBe(true);
          } else {
            expect(live).toBe(size >= LIVE_FROM);
          }

          // On touch screens (no hover), bots NEVER followPointer and NEVER have null lookAt (staring top-left)
          if (!hover) {
            expect(opts.followPointer).toBe(false);
            expect(opts.lookAt).not.toBeNull();
          }

          // Still bots and reduced-motion bots MUST rotate body to FACE_FRONT
          if (!live || reducedMotion) {
            expect(opts.view).toEqual(FACE_FRONT);
            expect(opts.view).toEqual({ yaw: -BASE_YAW, pitch: -BASE_PITCH / 2 });
          } else {
            expect(opts.view).toEqual({ yaw: 0, pitch: 0 });
          }

          // When not following pointer and mood has no fixed gaze, gaze defaults to FRONT
          if (!opts.followPointer && (mood === "idle" || mood === "happy" || mood === "love" || mood === "waiting")) {
            expect(opts.lookAt).toEqual(FRONT);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("mood routines yield strictly positive durations, bounded gazes in [-1, 1], and periodic page turns for reading", () => {
    const restArb = fc.option(
      fc.record({
        x: fc.double({ min: -1, max: 1, noNaN: true }),
        y: fc.double({ min: -1, max: 1, noNaN: true }),
      }),
      { nil: null },
    );

    fc.assert(
      fc.property(
        botMoodArb,
        restArb,
        fc.double({ min: 0, max: 0.999999, noNaN: true }),
        (mood, rest, randVal) => {
          const gen = routine(mood, rest, () => randVal);
          if (!BUSY.includes(mood)) {
            expect(gen.next().done).toBe(true);
            return;
          }

          const beats = Array.from({ length: 18 }, () => {
            const step = gen.next();
            expect(step.done).toBe(false);
            return step.value;
          });

          for (const b of beats) {
            expect(Number.isFinite(b.ms)).toBe(true);
            expect(b.ms).toBeGreaterThan(0);
            if (b.lookAt) {
              expect(b.lookAt.x).toBeGreaterThanOrEqual(-1);
              expect(b.lookAt.x).toBeLessThanOrEqual(1);
              expect(b.lookAt.y).toBeGreaterThanOrEqual(-1);
              expect(b.lookAt.y).toBeLessThanOrEqual(1);
            }
          }

          if (mood === "reading") {
            // 4 lines x 4 jumps + 1 page-turn beat + 1 return beat = 18 beats, with exactly 1 page turn
            expect(beats.filter((b) => b.page).length).toBe(1);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
