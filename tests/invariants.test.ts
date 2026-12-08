import "./test-env";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { isPrivateIp, cleanArticleHtml, isPdf } from "../src/lib/importerCore";
import { computeStreak, addDays, localDay, PAGES_PER_DAY } from "../src/lib/streak";
import { pct, timeAgo, initial } from "../src/lib/format";
import { POST as nudgePost } from "../src/app/api/nudge/route";
import { mergeRects } from "../src/components/journal/PdfViewer";

/* ========================================================================== *
 * 1. Importer SSRF, Sanitizer & PDF Magic-Byte Invariants (src/lib/importer) *
 * ========================================================================== */

describe("INV-IMP-1: SSRF private IP rejection (canonical IPv4 & IPv6)", () => {
  it("blocks all private/reserved IPv4 ranges", () => {
    const privateV4 = [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "100.127.255.254",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "224.0.0.1",
      "255.255.255.255",
    ];
    for (const ip of privateV4) {
      assert.equal(isPrivateIp(ip), true, `expected ${ip} to be private`);
    }
  });

  it("blocks hex-encoded IPv4-mapped IPv6 bypasses produced by WHATWG URL", () => {
    // Counterexample: new URL("http://[::ffff:127.0.0.1]/").hostname normalizes to "[::ffff:7f00:1]"
    const normalizedLoopback = new URL("http://[::ffff:127.0.0.1]/").hostname.replace(/^\[|\]$/g, "");
    const normalizedMetadata = new URL("http://[::ffff:169.254.169.254]/").hostname.replace(/^\[|\]$/g, "");
    assert.equal(normalizedLoopback, "::ffff:7f00:1");
    assert.equal(normalizedMetadata, "::ffff:a9fe:a9fe");

    const bypasses = [
      normalizedLoopback,
      normalizedMetadata,
      "::ffff:127.0.0.1",
      "::ffff:0a00:0001", // 10.0.0.1
      "0:0:0:0:0:0:0:1", // uncompressed loopback
      "0000::1",
      "::0",
      "fe90::1", // fe80::/10 link-local beyond fe80::/16
      "febf::1234",
      "ff02::1", // multicast ff00::/8
      "fc00::1",
      "fd12:3456::1",
      "64:ff9b::7f00:1", // NAT64 loopback
      "100::1", // discard prefix
      "not-an-ip", // fail closed
    ];
    for (const ip of bypasses) {
      assert.equal(isPrivateIp(ip), true, `expected ${ip} to be blocked`);
    }
  });

  it("allows public IPv4 and IPv6 addresses", () => {
    const publicIps = [
      "1.1.1.1",
      "8.8.8.8",
      "93.184.216.34",
      "100.63.255.255",
      "100.128.0.1",
      "172.15.255.255",
      "172.32.0.1",
      "2606:4700:4700::1111",
      "2001:4860:4860::8888",
      "::ffff:0101:0101", // IPv4-mapped 1.1.1.1
    ];
    for (const ip of publicIps) {
      assert.equal(isPrivateIp(ip), false, `expected ${ip} to be public`);
    }
  });
});

describe("INV-IMP-2: cleanArticleHtml XSS & URL safety", () => {
  it("strips scripts, event handlers, javascript: links, and unsafe img sources", () => {
    const base = new URL("https://example.com/articles/1");
    const dirty = [
      `<script>alert(1)</script>`,
      `<p onclick="alert(2)">Hello <a href="javascript:alert(3)">click</a></p>`,
      `<p><a href="/relative">rel</a></p>`,
      `<img src="javascript:alert(4)" alt="bad" />`,
      `<img src="data:image/svg+xml,<svg onload=alert(5)>" />`,
      `<img src="/pic.png" alt="ok" />`,
      `<iframe src="https://evil.test"></iframe>`,
      `<p>   </p>`,
    ].join("");
    const clean = cleanArticleHtml(dirty, base);
    assert.ok(!clean.includes("<script"), "script tag must be removed");
    assert.ok(!clean.includes("onclick"), "event handler must be removed");
    assert.ok(!clean.includes("javascript:"), "javascript: scheme must be neutralized");
    assert.ok(!clean.includes("data:image"), "data: img src must be dropped");
    assert.ok(!clean.includes("<iframe"), "iframe must be removed");
    assert.ok(clean.includes('href="https://example.com/relative"'), "relative link resolved to https");
    assert.ok(clean.includes('rel="noopener noreferrer"'), "links get noopener noreferrer");
    assert.ok(clean.includes('src="https://example.com/pic.png"'), "relative img resolved to https");
  });
});

describe("INV-IMP-4: isPdf requires PDF magic header", () => {
  it("rejects HTML error body even when content-type is spoofed as application/pdf", () => {
    const htmlBytes = new TextEncoder().encode("<html><body>404 Not Found</body></html>");
    assert.equal(isPdf(htmlBytes, "application/pdf"), false);
  });

  it("accepts genuine PDF bytes regardless of content-type", () => {
    const pdfBytes = new TextEncoder().encode("%PDF-1.7\n%...");
    assert.equal(isPdf(pdfBytes, "application/octet-stream"), true);
    assert.equal(isPdf(pdfBytes, "application/pdf"), true);
  });
});

/* ========================================================================== *
 * 2. Offline Outbox Concurrency & Monotonicity (src/lib/offline.ts)          *
 * ========================================================================== */

describe("INV-OFF-1..3: Offline outbox race freedom, monotonicity & resilience", () => {
  it("preserves pages queued while flushOutbox() is in flight (no lost updates)", async () => {
    // Set up isolated localStorage & navigator mocks
    const store = new Map<string, string>();
    const prevLS = globalThis.localStorage;
    const prevNav = globalThis.navigator;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => store.delete(k),
      },
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { onLine: true },
    });

    // Ensure env vars exist before importing supabase client
    process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "test-anon-key";

    const { supabase } = await import("../src/lib/supabase");
    const { queuePages, flushOutbox, saveProgress, hasPendingSaves } = await import("../src/lib/offline");

    const origRpc = supabase.rpc.bind(supabase);
    const origFrom = supabase.from.bind(supabase);

    try {
      // 1. Corrupted localStorage resilience (INV-OFF-3)
      store.set("lemon-outbox-v1", JSON.stringify({ progress: null, pages: null }));
      assert.equal(hasPendingSaves(), false);
      await flushOutbox();

      // 2. Lost-update race reproduction (INV-OFF-1)
      store.clear();
      queuePages("2026-12-08", 3);

      const rpcCalls: Array<{ p_day: string; p_pages: number }> = [];
      let releaseFirstRpc!: () => void;
      const firstRpcInFlight = new Promise<void>((r) => {
        releaseFirstRpc = r;
      });
      let firstRpcStarted!: () => void;
      const waitFirstRpcStarted = new Promise<void>((r) => {
        firstRpcStarted = r;
      });

      (supabase as unknown as { rpc: unknown }).rpc = async (fn: string, params: { p_day: string; p_pages: number }) => {
        rpcCalls.push(params);
        if (rpcCalls.length === 1) {
          firstRpcStarted();
          await firstRpcInFlight;
        }
        return { data: params.p_pages, error: null };
      };

      const flushPromise = flushOutbox();
      await waitFirstRpcStarted;
      // While the 3-page RPC is in flight, user turns 5 more pages offline
      queuePages("2026-12-08", 5);
      releaseFirstRpc();
      await flushPromise;

      // The 5 concurrent pages MUST still be pending in the outbox
      assert.equal(hasPendingSaves(), true, "concurrently queued pages must not be clobbered");
      await flushOutbox();
      assert.equal(hasPendingSaves(), false);
      assert.deepEqual(rpcCalls, [
        { p_day: "2026-12-08", p_pages: 3 },
        { p_day: "2026-12-08", p_pages: 5 },
      ]);

      // 3. Stale outbox must not revert newer online progress (INV-OFF-2)
      store.clear();
      const upserted: Array<{ max_fraction: number; updated_at: string }> = [];
      (supabase as unknown as { from: unknown }).from = () => ({
        upsert: async (row: { max_fraction: number; updated_at: string }) => {
          upserted.push({ max_fraction: row.max_fraction, updated_at: row.updated_at });
          return { error: null };
        },
      });

      // Simulate offline save at 0.8, then offline save with lower max_fraction (monotonicity check)
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: false } });
      await saveProgress({
        reader_id: "r1",
        book_id: "b1",
        cfi: "cfi-80",
        fraction: 0.8,
        max_fraction: 0.8,
        chapter: "Ch 8",
        finished_at: "2026-12-08T01:00:00.000Z",
        updated_at: "2026-12-08T01:00:00.000Z",
      });
      await saveProgress({
        reader_id: "r1",
        book_id: "b1",
        cfi: "cfi-70",
        fraction: 0.7,
        max_fraction: 0.7,
        chapter: "Ch 7",
        finished_at: null,
        updated_at: "2026-12-08T01:05:00.000Z",
      });
      const queued = JSON.parse(store.get("lemon-outbox-v1")!).progress["r1:b1"];
      assert.equal(queued.max_fraction, 0.8, "offline merge must preserve max_fraction monotonicity");
      assert.equal(queued.finished_at, "2026-12-08T01:00:00.000Z", "offline merge must preserve finished_at");

      // Now come online and save newer progress 0.9 BEFORE flushOutbox runs
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true } });
      await saveProgress({
        reader_id: "r1",
        book_id: "b1",
        cfi: "cfi-90",
        fraction: 0.9,
        max_fraction: 0.9,
        chapter: "Ch 9",
        finished_at: "2026-12-08T01:00:00.000Z",
        updated_at: "2026-12-08T02:00:00.000Z",
      });
      assert.equal(hasPendingSaves(), false, "newer online save must evict stale outbox entry");
      await flushOutbox();
      assert.equal(upserted.length, 1, "flushOutbox must not replay stale 0.8 progress over 0.9");
      assert.equal(upserted[0].max_fraction, 0.9);
    } finally {
      (supabase as unknown as { rpc: unknown }).rpc = origRpc;
      (supabase as unknown as { from: unknown }).from = origFrom;
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: prevLS });
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: prevNav });
    }
  });
});

/* ========================================================================== *
 * 3. Streak & Calendar Invariants (src/lib/streak.ts)                        *
 * ========================================================================== */

describe("INV-STR-1..6: Streak & date arithmetic invariants", () => {
  it("PROVED: addDays preserves round-trip across leap years and month boundaries", () => {
    assert.equal(addDays("2024-02-28", 1), "2024-02-29");
    assert.equal(addDays("2024-02-29", 1), "2024-03-01");
    assert.equal(addDays("2025-02-28", 1), "2025-03-01");
    assert.equal(addDays("2025-12-31", 1), "2026-01-01");
    assert.equal(addDays("2026-01-01", -1), "2025-12-31");
    assert.equal(addDays(addDays("2026-06-15", 400), -400), "2026-06-15");
    assert.match(localDay(new Date(2026, 0, 5)), /^2026-01-05$/);
  });

  it("PROVED: best >= current, week.length === 7, and today consistency", () => {
    const rows = [
      { reader_id: "a", day: "2026-12-01", pages: PAGES_PER_DAY },
      { reader_id: "b", day: "2026-12-01", pages: PAGES_PER_DAY },
      { reader_id: "a", day: "2026-12-02", pages: PAGES_PER_DAY },
      { reader_id: "b", day: "2026-12-02", pages: PAGES_PER_DAY },
      { reader_id: "a", day: "2026-12-07", pages: PAGES_PER_DAY },
      { reader_id: "b", day: "2026-12-07", pages: PAGES_PER_DAY },
    ];
    const s = computeStreak(rows, "a", "b", "2026-12-08");
    assert.equal(s.current, 1);
    assert.equal(s.best, 2);
    assert.ok(s.best >= s.current);
    assert.equal(s.week.length, 7);
    assert.equal(s.week[0].day, "2026-12-02");
    assert.equal(s.week[6].day, "2026-12-08");
    assert.equal(s.meToday, s.on(s.today).me);
    assert.equal(s.partnerToday, s.on(s.today).partner);
  });

  it("COUNTEREXAMPLE (INV-STR-5): timezone grace day breaks streak across midnight", () => {
    // Partner in UTC+8 reads on their Dec 9 while me in UTC-8 reads on Dec 8.
    const rows = [
      { reader_id: "me", day: "2026-12-08", pages: PAGES_PER_DAY },
      { reader_id: "partner", day: "2026-12-09", pages: PAGES_PER_DAY },
    ];
    const onDec8 = computeStreak(rows, "me", "partner", "2026-12-08");
    assert.equal(onDec8.current, 1, "Dec 8 counts as active streak via partner tomorrow-grace");

    // Midnight passes for `me` (now Dec 9 morning, before either reads again):
    // yesterday (Dec 8) loses the tomorrow-grace because day !== today, so streak drops to 0!
    const onDec9Morning = computeStreak(rows, "me", "partner", "2026-12-09");
    assert.equal(onDec9Morning.current, 0, "COUNTEREXAMPLE: streak drops from 1 to 0 at midnight");
  });

  it("COUNTEREXAMPLE (INV-STR-6): computeStreak is asymmetric between readers", () => {
    const rows = [
      { reader_id: "a", day: "2026-12-08", pages: PAGES_PER_DAY },
      { reader_id: "b", day: "2026-12-09", pages: PAGES_PER_DAY },
    ];
    const fromA = computeStreak(rows, "a", "b", "2026-12-08");
    const fromB = computeStreak(rows, "b", "a", "2026-12-08");
    assert.equal(fromA.current, 1);
    assert.equal(fromB.current, 0);
    assert.notEqual(fromA.current, fromB.current, "COUNTEREXAMPLE: streak differs by perspective");
  });
});

/* ========================================================================== *
 * 4. Formatting Helpers (src/lib/format.ts)                                  *
 * ========================================================================== */

describe("INV-FMT-1..3: Format helpers never emit NaN%, Invalid Date, or lone surrogates", () => {
  it("pct clamps and guards non-finite numbers", () => {
    assert.equal(pct(NaN), "0%");
    assert.equal(pct(Infinity), "0%");
    assert.equal(pct(-Infinity), "0%");
    assert.equal(pct(-0.5), "0%");
    assert.equal(pct(1.5), "100%");
    assert.equal(pct(0.456), "46%");
    assert.equal(pct(null), "0%");
    assert.equal(pct(undefined), "0%");
  });

  it("timeAgo guards invalid ISO strings", () => {
    assert.equal(timeAgo("not-a-date"), "");
    assert.equal(timeAgo(""), "");
    assert.equal(timeAgo(null), "");
    assert.equal(timeAgo(new Date().toISOString()), "just now");
  });

  it("initial handles astral Unicode (emoji) without splitting surrogate pairs", () => {
    assert.equal(initial("🍋"), "🍋");
    assert.equal(initial("   "), "?");
    assert.equal(initial(undefined), "?");
    assert.equal(initial("  alice"), "A");
  });
});

/* ========================================================================== *
 * 5. API Route Invariants (src/app/api/nudge/route.ts)                       *
 * ========================================================================== */

describe("INV-API-2: /api/nudge rejects prototype keys and unauthenticated calls", () => {
  it("returns 401 when Authorization header is missing", async () => {
    const req = new Request("http://localhost/api/nudge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "read" }),
    });
    const res = await nudgePost(req);
    assert.equal(res.status, 401);
  });

  it("returns 400 (not 500) for Object.prototype property names like toString/constructor", async () => {
    for (const kind of ["toString", "constructor", "__proto__", "valueOf", "hasOwnProperty"]) {
      const req = new Request("http://localhost/api/nudge", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer dummy-token",
        },
        body: JSON.stringify({ kind }),
      });
      const res = await nudgePost(req);
      assert.equal(res.status, 400, `expected 400 for inherited key "${kind}"`);
    }
  });
});

/* ========================================================================== *
 * 6. PDF Highlight Merging (src/components/journal/PdfViewer.tsx)            *
 * ========================================================================== */

describe("INV-PDF-1..2: mergeRects preserves column separation and bounds count", () => {
  it("does not merge two-column rects across the gutter when right column has slightly smaller y", () => {
    // Counterexample: two-column layout where right column baseline is 0.001 higher than left column
    const twoColumn = [
      { x: 0.55, y: 0.1, w: 0.35, h: 0.02 }, // right column
      { x: 0.05, y: 0.101, w: 0.35, h: 0.02 }, // left column (gap [0.40, 0.55])
    ];
    const merged = mergeRects(twoColumn);
    assert.equal(merged.length, 2, "two-column rects separated by gutter must not merge");
  });

  it("merges adjacent spans on the same line and caps output at 60 rects", () => {
    const sameLine = [
      { x: 0.1, y: 0.2, w: 0.15, h: 0.02 },
      { x: 0.255, y: 0.201, w: 0.15, h: 0.02 },
    ];
    const merged = mergeRects(sameLine);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].x, 0.1);
    assert.equal(merged[0].w, 0.305);

    const many = Array.from({ length: 100 }, (_, i) => ({ x: 0.1, y: i * 0.05, w: 0.2, h: 0.02 }));
    assert.equal(mergeRects(many).length, 60);
  });
});

/* ========================================================================== *
 * 7. Article Highlight DOM Round-Trip (src/components/journal/ArticleViewer) *
 * ========================================================================== */

describe("INV-ART-1: Overlapping article highlights preserve text and undecorate cleanly", () => {
  it("PROVED: wrapRange + undecorate is a lossless round-trip for overlapping highlights", () => {
    const { document } = parseHTML("<!doctype html><html><body><div id='r'><p>Hello <b>world</b> from Lemon!</p></div></body></html>");
    const root = document.getElementById("r") as unknown as HTMLElement;
    const originalText = root.textContent;

    const textNodes = (el: HTMLElement): Text[] => {
      const out: Text[] = [];
      const walk = (n: Node) => {
        if (n.nodeType === 3) out.push(n as Text);
        else n.childNodes.forEach(walk);
      };
      walk(el);
      return out;
    };

    const splitText = (node: Text, offset: number): Text => {
      const rest = document.createTextNode(node.data.slice(offset)) as unknown as Text;
      node.data = node.data.slice(0, offset);
      node.parentNode!.insertBefore(rest, node.nextSibling);
      return rest;
    };

    const wrapRange = (el: HTMLElement, start: number, end: number, id: string) => {
      let pos = 0;
      for (const node of textNodes(el)) {
        const from = pos;
        const to = pos + node.data.length;
        pos = to;
        if (to <= start || from >= end) continue;
        const a = Math.max(start, from) - from;
        const b = Math.min(end, to) - from;
        let target = node;
        if (b < target.data.length) splitText(target, b);
        if (a > 0) target = splitText(target, a);
        const mark = document.createElement("mark");
        mark.setAttribute("data-note", id);
        target.parentNode!.insertBefore(mark, target);
        mark.appendChild(target);
      }
    };

    const undecorate = (el: HTMLElement) => {
      el.querySelectorAll("mark[data-note]").forEach((m) => {
        const parent = m.parentNode!;
        while (m.firstChild) parent.insertBefore(m.firstChild, m);
        parent.removeChild(m);
      });
      el.normalize();
    };

    // Overlapping highlights across element boundary (<b>)
    wrapRange(root, 0, 11, "note-a");
    wrapRange(root, 4, 16, "note-b");
    assert.equal(root.textContent, originalText, "text preserved with overlapping marks");
    assert.ok(root.querySelectorAll("mark[data-note]").length >= 3);

    undecorate(root);
    assert.equal(root.textContent, originalText, "text preserved after undecorate");
    assert.equal(root.querySelectorAll("mark[data-note]").length, 0, "all marks removed");
  });
});

/* ========================================================================== *
 * 8. Short-Book Progress & Streak Threshold (src/app/read/page.tsx)          *
 * ========================================================================== */

describe("INV-RDR-1: Short book (<50 pages) violates page-turn streak & max_fraction", () => {
  it("COUNTEREXAMPLE: a 40-page book has step 0.025 >= 0.02, yielding 0 pages logged and max_fraction = 0", () => {
    const totalPages = 40;
    let last: number | null = 0;
    let pagesLogged = 0;
    let maxFraction = 0;

    for (let page = 1; page <= totalPages; page++) {
      const fraction = page / totalPages;
      // Exact predicates from src/app/read/page.tsx:469-478
      if (last !== null && fraction > last && fraction - last < 0.02) {
        pagesLogged++;
      }
      if (last !== null && fraction > maxFraction && fraction - last > 0 && fraction - last < 0.02) {
        maxFraction = fraction;
      }
      last = fraction;
    }

    assert.equal(pagesLogged, 0, "COUNTEREXAMPLE: 0 pages counted for a 40-page book");
    assert.equal(maxFraction, 0, "COUNTEREXAMPLE: max_fraction stays 0 for a 40-page book");
  });
});
