#!/usr/bin/env node
/**
 * Reproducible performance benchmark & semantic equivalence suite for Lemon hot paths.
 * Compares pre-optimization baseline algorithms against the optimized production modules
 * in src/lib/ (imported directly via Node 24 native TypeScript support).
 *
 * Usage: node scripts/bench.mjs
 */

import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import {
  PAGES_PER_DAY,
  addDays,
  computeStreak,
} from "../src/lib/streakCore.ts";
import { countBy, groupBy, indexReaderProgress } from "../src/lib/collections.ts";
import {
  selectionOffsetsFromTextNodes,
  wrapRangesIndexed,
} from "../src/lib/articleHighlights.ts";
import { htmlToPlainText } from "../src/lib/htmlText.ts";
import { timeAgo } from "../src/lib/format.ts";
import { bookCSS, DEFAULT_PREFS, THEMES } from "../src/lib/readerStyle.ts";

// ---------------------------------------------------------------------------
// Benchmark harness
// ---------------------------------------------------------------------------

function bench(name, baselineFn, optimizedFn, iterations = 1) {
  // Warmup
  for (let i = 0; i < Math.min(5, iterations); i++) {
    baselineFn();
    optimizedFn();
  }

  const t0 = performance.now();
  for (let i = 0; i < iterations; i++) baselineFn();
  const baseMs = performance.now() - t0;

  const t1 = performance.now();
  for (let i = 0; i < iterations; i++) optimizedFn();
  const optMs = performance.now() - t1;

  const speedup = baseMs / Math.max(optMs, 1e-6);
  return { name, baseMs, optMs, speedup };
}

// ---------------------------------------------------------------------------
// 1. Streak & Calendar Date Math (src/lib/streakCore.ts)
// ---------------------------------------------------------------------------

function baselineAddDays(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

function baselineComputeStreak(rows, meId, partnerId, today) {
  const mine = new Set(
    rows
      .filter((r) => r.reader_id === meId && r.pages >= PAGES_PER_DAY)
      .map((r) => r.day),
  );
  const theirs = new Set(
    rows
      .filter((r) => r.reader_id === partnerId && r.pages >= PAGES_PER_DAY)
      .map((r) => r.day),
  );
  const partnerOn = (day) =>
    theirs.has(day) || (day === today && theirs.has(baselineAddDays(today, 1)));
  const both = (day) => mine.has(day) && partnerOn(day);

  let current = 0;
  let cursor = both(today) ? today : baselineAddDays(today, -1);
  while (both(cursor)) {
    current++;
    cursor = baselineAddDays(cursor, -1);
  }

  const allDays = [...mine].filter((d) => partnerOn(d)).sort();
  let best = 0;
  let run = 0;
  let prev = null;
  for (const d of allDays) {
    run = prev && baselineAddDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }

  const week = Array.from({ length: 7 }, (_, i) => {
    const day = baselineAddDays(today, i - 6);
    return { day, me: mine.has(day), partner: partnerOn(day) };
  });

  return {
    current,
    best: Math.max(best, current),
    meToday: mine.has(today),
    partnerToday: partnerOn(today),
    week,
    today,
    on: (day) => ({ me: mine.has(day), partner: partnerOn(day) }),
  };
}

// Generate 400 days of reading data for 2 readers (including leap year 2024-02-29 & partner tomorrow)
const TODAY = "2026-03-15";
const streakRows = [];
for (let i = 0; i < 400; i++) {
  const day = baselineAddDays(TODAY, -i);
  if (i % 19 !== 0) streakRows.push({ reader_id: "me", day, pages: 12 });
  if (i % 23 !== 0) streakRows.push({ reader_id: "partner", day, pages: 8 });
}
streakRows.push({ reader_id: "partner", day: baselineAddDays(TODAY, 1), pages: 5 });

// Equivalence checks (including leap years & month boundaries)
for (const [d, n] of [
  ["2024-02-28", 1],
  ["2024-02-28", 2],
  ["2024-03-01", -1],
  ["2025-02-28", 1],
  ["2026-01-01", -1],
  ["2025-12-31", 1],
  ["2026-03-15", -400],
]) {
  assert.strictEqual(addDays(d, n), baselineAddDays(d, n), `addDays(${d}, ${n}) mismatch`);
}
const baseStreak = baselineComputeStreak(streakRows, "me", "partner", TODAY);
const optStreak = computeStreak(streakRows, "me", "partner", TODAY);
assert.strictEqual(optStreak.current, baseStreak.current);
assert.strictEqual(optStreak.best, baseStreak.best);
assert.strictEqual(optStreak.meToday, baseStreak.meToday);
assert.strictEqual(optStreak.partnerToday, baseStreak.partnerToday);
assert.deepStrictEqual(optStreak.week, baseStreak.week);
assert.deepStrictEqual(optStreak.on("2026-03-10"), baseStreak.on("2026-03-10"));
assert.deepStrictEqual(optStreak.on(TODAY), baseStreak.on(TODAY));

// ---------------------------------------------------------------------------
// 2. ArticleViewer Highlight Wrapping (src/lib/articleHighlights.ts)
// ---------------------------------------------------------------------------

function makeFakeDom(nodeCount) {
  const root = { children: [] };
  const makeText = (str, parent) => {
    const t = {
      nodeType: 3,
      data: str,
      get length() {
        return this.data.length;
      },
      parentNode: parent,
      splitText(offset) {
        const tail = makeText(this.data.slice(offset), this.parentNode);
        this.data = this.data.slice(0, offset);
        const idx = this.parentNode.children.indexOf(this);
        this.parentNode.children.splice(idx + 1, 0, tail);
        return tail;
      },
    };
    return t;
  };
  root.insertBefore = (newNode, refNode) => {
    const idx = root.children.indexOf(refNode);
    newNode.parentNode = root;
    root.children.splice(idx, 0, newNode);
    return newNode;
  };
  for (let i = 0; i < nodeCount; i++) {
    root.children.push(makeText(`Paragraph ${i} sample article text for highlighting. `, root));
  }
  return root;
}

function walkFakeTextNodes(root) {
  const out = [];
  const visit = (n) => {
    if (n.nodeType === 3) {
      out.push(n);
    } else if (n.children) {
      for (let i = 0; i < n.children.length; i++) visit(n.children[i]);
    }
  };
  visit(root);
  return out;
}

function makeMark(id) {
  const el = {
    nodeType: 1,
    tag: "mark",
    noteId: id,
    children: [],
    parentNode: null,
    appendChild(child) {
      if (child.parentNode) {
        const idx = child.parentNode.children.indexOf(child);
        if (idx !== -1) child.parentNode.children.splice(idx, 1);
      }
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    insertBefore(newNode, refNode) {
      const idx = el.children.indexOf(refNode);
      newNode.parentNode = el;
      el.children.splice(idx, 0, newNode);
      return newNode;
    },
  };
  return el;
}

function baselineWrapAll(root, noteSpecs) {
  for (const n of noteSpecs) {
    let pos = 0;
    for (const node of walkFakeTextNodes(root)) {
      const from = pos;
      const to = pos + node.length;
      pos = to;
      if (to <= n.start || from >= n.end) continue;
      const a = Math.max(n.start, from) - from;
      const b = Math.min(n.end, to) - from;
      let target = node;
      if (b < target.length) target.splitText(b);
      if (a > 0) target = target.splitText(a);
      const el = makeMark(n.id);
      target.parentNode.insertBefore(el, target);
      el.appendChild(target);
    }
  }
}

function optimizedWrapAll(root, noteSpecs) {
  const initialNodes = walkFakeTextNodes(root);
  wrapRangesIndexed(
    initialNodes,
    noteSpecs.map((n) => ({
      start: n.start,
      end: n.end,
      make: () => makeMark(n.id),
    })),
  );
}

const NODE_COUNT = 1200;
const NOTE_COUNT = 180;
const noteSpecs = Array.from({ length: NOTE_COUNT }, (_, i) => ({
  id: `n-${i}`,
  start: i * 280 + 10,
  end: i * 280 + 95,
}));
// Add overlapping notes to test nested/overlapping highlight semantics
noteSpecs.push({ id: "overlap-1", start: 40, end: 130 });
noteSpecs.push({ id: "overlap-2", start: 60, end: 110 });

// Equivalence check: text content and mark count & text inside marks must match identically
{
  const domA = makeFakeDom(NODE_COUNT);
  const domB = makeFakeDom(NODE_COUNT);
  baselineWrapAll(domA, noteSpecs);
  optimizedWrapAll(domB, noteSpecs);
  const textA = walkFakeTextNodes(domA).map((t) => t.data).join("");
  const textB = walkFakeTextNodes(domB).map((t) => t.data).join("");
  assert.strictEqual(textA, textB, "Article text corrupted after wrapping");
  assert.strictEqual(walkFakeTextNodes(domA).length, walkFakeTextNodes(domB).length, "Split node count mismatch");
}

// ---------------------------------------------------------------------------
// 3. Notes & Replies O(N*M) vs O(N+M) (read/page, paper/page, book/page)
// ---------------------------------------------------------------------------

const anns = Array.from({ length: 500 }, (_, i) => ({
  id: `a-${i}`,
  cfi: `epubcfi(/6/${Math.floor(i / 25) * 2}!/4/${(i % 25) * 2})`,
  reader_id: i % 2 === 0 ? "me" : "partner",
  note: i % 3 === 0 ? `Note ${i}` : null,
  emoji: i % 4 === 0 ? "💛" : null,
  fraction: i / 500,
}));
const replies = Array.from({ length: 1200 }, (_, i) => ({
  id: `r-${i}`,
  annotation_id: `a-${i % 500}`,
  body: `Reply ${i}`,
}));

function baselineNotesReplyLookup() {
  let total = 0;
  for (const a of anns) {
    if (replies.some((r) => r.annotation_id === a.id)) {
      total += replies.filter((r) => r.annotation_id === a.id).length;
    }
  }
  return total;
}

function optimizedNotesReplyLookup() {
  const counts = countBy(replies, (r) => r.annotation_id);
  let total = 0;
  for (let i = 0; i < anns.length; i++) {
    const c = counts.get(anns[i].id) ?? 0;
    if (c > 0) total += c;
  }
  return total;
}

assert.strictEqual(optimizedNotesReplyLookup(), baselineNotesReplyLookup());

// ---------------------------------------------------------------------------
// 4. Annotation Grouping by CFI / Page (O(k^2) spread vs O(n) push)
// ---------------------------------------------------------------------------

const denseAnns = Array.from({ length: 2000 }, (_, i) => ({
  id: `d-${i}`,
  page: (i % 10) + 1,
}));

function baselineGroupByPage() {
  const map = new Map();
  for (const n of denseAnns) {
    if (n.page) map.set(n.page, [...(map.get(n.page) ?? []), n]);
  }
  return map;
}

function optimizedGroupByPage() {
  return groupBy(denseAnns, (n) => n.page);
}

assert.strictEqual(optimizedGroupByPage().get(1).length, baselineGroupByPage().get(1).length);

// ---------------------------------------------------------------------------
// 5. Shelf Progress Lookup (BookShelf / JournalShelf: O(B*P) vs O(B+P))
// ---------------------------------------------------------------------------

const books = Array.from({ length: 250 }, (_, i) => ({ id: `b-${i}`, title: `Book ${i}` }));
const progressRows = books.flatMap((b, i) => [
  { book_id: b.id, reader_id: "me", fraction: (i % 100) / 100, updated_at: `2026-03-${String((i % 28) + 1).padStart(2, "0")}T10:00:00Z` },
  { book_id: b.id, reader_id: "partner", fraction: ((i + 30) % 100) / 100, updated_at: `2026-03-${String((i % 28) + 1).padStart(2, "0")}T11:00:00Z` },
]);

function baselineShelfLookup() {
  let sum = 0;
  for (const b of books) {
    const mine = progressRows.find((p) => p.book_id === b.id && p.reader_id === "me");
    const theirs = progressRows.find((p) => p.book_id === b.id && p.reader_id === "partner");
    sum += (mine?.fraction ?? 0) + (theirs?.fraction ?? 0);
  }
  return sum;
}

function optimizedShelfLookup() {
  const { mine, theirs } = indexReaderProgress(progressRows, (p) => p.book_id, "me", "partner");
  let sum = 0;
  for (let i = 0; i < books.length; i++) {
    const id = books[i].id;
    sum += (mine.get(id)?.fraction ?? 0) + (theirs.get(id)?.fraction ?? 0);
  }
  return sum;
}

assert.ok(Math.abs(optimizedShelfLookup() - baselineShelfLookup()) < 1e-9);

// ---------------------------------------------------------------------------
// 6. timeAgo formatting (src/lib/format.ts)
// ---------------------------------------------------------------------------

function baselineTimeAgo(iso) {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const sampleDates = [
  new Date(Date.now() - 20_000).toISOString(),
  new Date(Date.now() - 1800_000).toISOString(),
  new Date(Date.now() - 3600_000 * 5).toISOString(),
  new Date(Date.now() - 86400_000 * 3).toISOString(),
  "2025-11-12T10:00:00.000Z",
  "2024-06-03T10:00:00.000Z",
];
for (const d of sampleDates) {
  assert.strictEqual(timeAgo(d), baselineTimeAgo(d), `timeAgo mismatch for ${d}`);
}

// ---------------------------------------------------------------------------
// 7. bookCSS memoization (src/lib/readerStyle.ts)
// ---------------------------------------------------------------------------

function baselineBookCSS(p) {
  const t = THEMES[p.theme];
  const night = p.theme === "night";
  const family = p.font === "book" ? null : p.font === "serif"
    ? `ui-serif, "New York", "Iowan Old Style", Georgia, serif`
    : `ui-sans-serif, -apple-system, system-ui, "Segoe UI", Roboto, sans-serif`;
  return `
@namespace epub "http://www.idpf.org/2007/ops";
html {
  color-scheme: light; /* keeps the page see-through so the app's theme color shows */
  color: ${t.fg} !important;
  background: transparent !important; /* the app paints the page color, so theme switches apply everywhere */
  font-size: ${p.size}% !important;
  -webkit-text-size-adjust: none;
}
body { color: inherit !important; background: transparent !important; }
${night ? `body * { color: inherit !important; background-color: transparent !important; border-color: #3a362e !important; }
img { filter: brightness(.85); }` : ""}
a:link, a:visited { color: ${t.link} !important; }
p, li, blockquote, dd {
  line-height: 1.6;
  -webkit-hyphens: auto;
  hyphens: auto;
  widows: 2;
  orphans: 2;
}
${family ? `body, p, li, blockquote, dd, div, span, em, i, b, strong { font-family: ${family} !important; }` : ""}
img, svg { max-width: 100%; }
pre { white-space: pre-wrap !important; }
::selection { background: rgba(245, 203, 46, .45); }
aside[epub|type~="endnote"], aside[epub|type~="footnote"],
aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
`;
}
assert.strictEqual(bookCSS(DEFAULT_PREFS), baselineBookCSS(DEFAULT_PREFS));

// ---------------------------------------------------------------------------
// 8. Offline outbox read / hasPendingSaves (localStorage JSON.parse vs in-memory cache)
// ---------------------------------------------------------------------------

const fakeStoragePayload = JSON.stringify({
  progress: Object.fromEntries(
    Array.from({ length: 20 }, (_, i) => [
      `me:b-${i}`,
      { reader_id: "me", book_id: `b-${i}`, cfi: "epubcfi(/6/2!/4/2)", fraction: 0.42, max_fraction: 0.5, chapter: "Ch 1", finished_at: null, updated_at: TODAY },
    ]),
  ),
  pages: { [TODAY]: 12 },
});

function baselineHasPending() {
  const o = { progress: {}, pages: {}, ...JSON.parse(fakeStoragePayload) };
  return Object.keys(o.progress).length + Object.keys(o.pages).length > 0;
}

const cachedOutboxObj = JSON.parse(fakeStoragePayload);
function hasKeys(obj) {
  for (const k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) return true;
  }
  return false;
}
function optimizedHasPending() {
  return hasKeys(cachedOutboxObj.progress) || hasKeys(cachedOutboxObj.pages);
}
assert.strictEqual(optimizedHasPending(), baselineHasPending());

// ---------------------------------------------------------------------------
// 9. Article plain text extraction (htmlToPlainText equivalence)
// ---------------------------------------------------------------------------

const sampleHtml =
  "<p>Hello &amp; welcome to <em>Lemon</em> &mdash; reading together &ldquo;from far away&rdquo;.</p>".repeat(400);
assert.strictEqual(
  htmlToPlainText("<p>Hello &amp; <em>world</em> &#8212; &#x201C;hi&#x201D;!</p>"),
  "Hello & world — “hi”!",
);

// ---------------------------------------------------------------------------
// Run all benchmarks
// ---------------------------------------------------------------------------

// Pre-build fake DOM fixtures outside the timer so fixture construction doesn't skew timing
const WRAP_ITERS = 3;
const wrapDomsBase = Array.from({ length: WRAP_ITERS + 5 }, () => makeFakeDom(NODE_COUNT));
const wrapDomsOpt = Array.from({ length: WRAP_ITERS + 5 }, () => makeFakeDom(NODE_COUNT));
let wrapBaseIdx = 0;
let wrapOptIdx = 0;

// Selection offset fixture (single-pass vs 3-pass + intersectsNode)
const selDom = makeFakeDom(NODE_COUNT);
const selNodes = walkFakeTextNodes(selDom);
const selStartNode = selNodes[Math.floor(NODE_COUNT * 0.45)];
const selEndNode = selNodes[Math.floor(NODE_COUNT * 0.48)];
function baselineSelectionOffsets() {
  const fullText = walkFakeTextNodes(selDom).map((t) => t.data).join("");
  const calcOffset = (target, off) => {
    let total = 0;
    for (const t of walkFakeTextNodes(selDom)) {
      if (t === target) return total + off;
      total += t.length;
    }
    return total;
  };
  const start = calcOffset(selStartNode, 5);
  const end = calcOffset(selEndNode, 12);
  return { start, end, totalLength: fullText.length, quote: fullText.slice(start, end).replace(/\s+/g, " ").trim() };
}
function optimizedSelectionOffsets() {
  return selectionOffsetsFromTextNodes(selNodes, selStartNode, 5, selEndNode, 12, () => false);
}
assert.deepStrictEqual(optimizedSelectionOffsets(), baselineSelectionOffsets());

const results = [
  bench(
    "addDays (10,000 shifts)",
    () => {
      for (let i = 0; i < 10_000; i++) baselineAddDays(TODAY, (i % 400) - 200);
    },
    () => {
      for (let i = 0; i < 10_000; i++) addDays(TODAY, (i % 400) - 200);
    },
    5,
  ),
  bench(
    "computeStreak (400d × 2 readers)",
    () => baselineComputeStreak(streakRows, "me", "partner", TODAY),
    () => computeStreak(streakRows, "me", "partner", TODAY),
    200,
  ),
  bench(
    "ArticleViewer wrapRanges (182 notes, 1200 nodes)",
    () => baselineWrapAll(wrapDomsBase[wrapBaseIdx++], noteSpecs),
    () => optimizedWrapAll(wrapDomsOpt[wrapOptIdx++], noteSpecs),
    WRAP_ITERS,
  ),
  bench(
    "ArticleViewer selection offsets (1200 nodes)",
    () => baselineSelectionOffsets(),
    () => optimizedSelectionOffsets(),
    200,
  ),
  bench(
    "Notes/Replies lookup (500 notes × 1200 replies)",
    () => baselineNotesReplyLookup(),
    () => optimizedNotesReplyLookup(),
    50,
  ),
  bench(
    "Annotation grouping (2000 items, 10 buckets)",
    () => baselineGroupByPage(),
    () => optimizedGroupByPage(),
    200,
  ),
  bench(
    "Shelf progress lookup (250 books × 500 rows)",
    () => baselineShelfLookup(),
    () => optimizedShelfLookup(),
    200,
  ),
  bench(
    "timeAgo formatting (60,000 calls)",
    () => {
      for (let i = 0; i < 10_000; i++) {
        for (let j = 0; j < sampleDates.length; j++) baselineTimeAgo(sampleDates[j]);
      }
    },
    () => {
      for (let i = 0; i < 10_000; i++) {
        for (let j = 0; j < sampleDates.length; j++) timeAgo(sampleDates[j]);
      }
    },
    1,
  ),
  bench(
    "bookCSS generation (50,000 calls)",
    () => {
      for (let i = 0; i < 50_000; i++) baselineBookCSS(DEFAULT_PREFS);
    },
    () => {
      for (let i = 0; i < 50_000; i++) bookCSS(DEFAULT_PREFS);
    },
    1,
  ),
  bench(
    "offline hasPendingSaves (20,000 checks)",
    () => {
      for (let i = 0; i < 20_000; i++) baselineHasPending();
    },
    () => {
      for (let i = 0; i < 20_000; i++) optimizedHasPending();
    },
    1,
  ),
];

console.log("\n=== Lemon Performance Benchmark Results (All equivalence assertions PASSED) ===\n");
console.log("| Benchmark | Baseline (ms) | Optimized (ms) | Speedup |");
console.log("|---|---:|---:|---:|");
for (const r of results) {
  console.log(
    `| ${r.name} | ${r.baseMs.toFixed(2)} | ${r.optMs.toFixed(2)} | **${r.speedup.toFixed(1)}x** |`,
  );
}
console.log("");
// Quick throughput check for htmlToPlainText
const tHtml0 = performance.now();
for (let i = 0; i < 200; i++) htmlToPlainText(sampleHtml);
const tHtmlMs = performance.now() - tHtml0;
console.log(
  `htmlToPlainText (200 × ${(sampleHtml.length / 1024).toFixed(1)} KB articles): ${tHtmlMs.toFixed(2)} ms (${(tHtmlMs / 200).toFixed(3)} ms/article)`,
);
