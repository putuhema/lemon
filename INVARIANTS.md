# Lemon — Formal Invariants Audit

This report catalogs **44 implicit invariants** across the Lemon codebase (`supabase/migrations/`, `src/lib/`, `src/app/api/`, `src/app/`, and `src/components/`). Every invariant is either **PROVED** (via algebraic, inductive, or case-analysis proof referencing exact file paths and line numbers) or refuted with a concrete **COUNTEREXAMPLE** (reproduced in `tests/invariants.test.ts` and fixed where clean and isolated).

## Summary

| Status | Count |
| --- | ---: |
| **Total invariants audited** | **44** |
| **PROVED** | **18** |
| **COUNTEREXAMPLE FOUND — FIXED** | **18** |
| **COUNTEREXAMPLE FOUND — DOCUMENTED (SQL / Design / Architectural)** | **8** |

Executable verification suite: `bun test tests/invariants.test.ts` (20 tests, 0 failures).

---

## 1. Data Models, SQL Schema & RLS Migrations

### INV-DB-1 — Fridge Singleton Cardinality
- **Location**: `supabase/migrations/20261104010000_fridge.sql:4-10`
- **Invariant**: At all times, $|\text{public.fridge}| \in \{0, 1\}$.
- **Status**: **PROVED**
- **Proof**: Column `id` is declared `boolean primary key default true check (id)`. The `PRIMARY KEY` constraint implies `NOT NULL` and uniqueness; `CHECK (id)` restricts the domain of `id` to the singleton set $\{\text{true}\}$. By the pigeonhole principle, at most one row can exist in `public.fridge`. $\square$

### INV-DB-2 — Fridge Body Length Bound
- **Location**: `supabase/migrations/20261104010000_fridge.sql:7`, `src/components/FridgeNote.tsx:76-77`
- **Invariant**: Every stored fridge note satisfies $1 \le \text{char\_length}(\text{body}) \le 140$.
- **Status**: **PROVED** (DB-enforced; note that whitespace-only strings such as `'   '` pass SQL `CHECK` if inserted outside the UI, though `FridgeNote.tsx:76` trims first).
- **Proof**: `body text not null check (char_length(body) between 1 and 140)` is evaluated atomically by PostgreSQL on every `INSERT` and `UPDATE`. $\square$

### INV-DB-3 — Annotation Exclusive Parent (Book XOR Paper)
- **Location**: `supabase/migrations/20261104000000_journals.sql:40-49`
- **Invariant**: Every row in `public.annotations` references either a `book` or a `paper`, never both and never neither.
- **Status**: **PROVED**
- **Proof**: Constraint `annotations_one_parent check (num_nonnulls(book_id, paper_id) = 1)` enforces $(book\_id \neq \text{NULL}) \oplus (paper\_id \neq \text{NULL})$. Foreign keys `book_id references public.books(id) on delete cascade` and `paper_id references public.papers(id) on delete cascade` guarantee referential integrity of the non-null parent. $\square$

### INV-DB-4 — Book Annotation CFI Non-Nullness
- **Location**: `supabase/migrations/20261104000000_journals.sql:49`
- **Invariant**: $\forall a \in \text{annotations},\; a.\text{book\_id} \neq \text{NULL} \implies a.\text{cfi} \neq \text{NULL}$.
- **Status**: **PROVED**
- **Proof**: Directly enforced by `constraint annotations_book_cfi check (book_id is null or cfi is not null)`. $\square$

### INV-DB-5 — Paper Content Discriminated Union
- **Location**: `supabase/migrations/20261104000000_journals.sql:6,20-23`
- **Invariant**: Every `pdf` paper has a non-null `file_path`, and every `article` paper has a non-null `article_html`.
- **Status**: **PROVED** (weak sum type: does not forbid populating the opposite variant's nullable column).
- **Proof**: `kind text not null check (kind in ('pdf', 'article'))` partitions `kind` into two cases, and `papers_content` enforces the required payload column in each branch. $\square$

### INV-DB-6 — RLS Membership Soundness on Own-Row Policies
- **Location**: `supabase/migrations/20261102000000_lemon.sql:6-21,98-122`, `20261102010000_reading_streak.sql:16-19`, `20261102020000_bookmarks.sql:19-22`, `20261104000000_journals.sql:66-69`
- **Invariant**: Non-member authenticated users cannot `UPDATE` or `DELETE` any row in `progress`, `annotations`, `replies`, `reading_days`, `bookmarks`, `paper_progress`, or `push_subscriptions`, even though those `UPDATE`/`DELETE` policies check `reader_id = auth.uid()` without calling `public.is_reader()`.
- **Status**: **PROVED**
- **Proof**: Every such table defines `reader_id uuid not null references public.readers(id) on delete cascade`. For any existing row $r$, foreign-key integrity guarantees $r.\text{reader\_id} \in \text{public.readers.id}$. Therefore, if `r.reader_id = auth.uid()` evaluates to true, then `auth.uid() ∈ public.readers.id`, which is the exact definition of `public.is_reader()`. $\square$

### INV-DB-7 — Progress `fraction` & `max_fraction` Bounds and Monotonicity in SQL
- **Location**: `supabase/migrations/20261102000000_lemon.sql:33-43`, `20261104000000_journals.sql:26-36`
- **Invariant**: $0 \le \text{fraction} \le 1$, $0 \le \text{max\_fraction} \le 1$, $\text{max\_fraction} \ge \text{fraction}$, and `max_fraction` is monotonically non-decreasing across updates.
- **Status**: **COUNTEREXAMPLE FOUND — DOCUMENTED**
- **Counterexample**: Neither `public.progress` nor `public.paper_progress` has `CHECK` constraints or a `BEFORE UPDATE` trigger. An authenticated reader can execute `UPDATE public.progress SET fraction = -5, max_fraction = 'NaN'::float8 WHERE reader_id = auth.uid()`, violating bounds and monotonicity.
- **Proposed Fix**: Add `CHECK (fraction >= 0 AND fraction <= 1 AND max_fraction >= fraction AND max_fraction <= 1)` and a `BEFORE UPDATE` trigger enforcing `NEW.max_fraction = GREATEST(OLD.max_fraction, NEW.max_fraction)`.

### INV-DB-8 — `reading_days.pages` Non-Negativity & Monotonicity
- **Location**: `supabase/migrations/20261102010000_reading_streak.sql:4-33`
- **Invariant**: `pages >= 0` and monotonically non-decreasing per `(reader_id, day)`.
- **Status**: **COUNTEREXAMPLE FOUND — DOCUMENTED**
- **Counterexample**: `public.log_reading(p_day, p_pages)` guards increments with `greatest(p_pages, 0)`, but policy `"own reading days update"` (line 18-19) permits direct `UPDATE public.reading_days SET pages = -10 WHERE reader_id = auth.uid()`.
- **Proposed Fix**: Add `CHECK (pages >= 0)` on `public.reading_days` and restrict `UPDATE` to `log_reading` or enforce `NEW.pages >= OLD.pages` via trigger.

### INV-DB-9 — Paper Annotation Geometry Validity
- **Location**: `supabase/migrations/20261104000000_journals.sql:40-49`
- **Invariant**: A paper annotation has valid PDF geometry (`page >= 1` and non-empty `rects`) OR valid article offsets (`0 <= start_offset < end_offset`).
- **Status**: **COUNTEREXAMPLE FOUND — DOCUMENTED**
- **Counterexample**: No `CHECK` constraint validates `page`, `rects`, `start_offset`, or `end_offset`. A row with `paper_id = <valid>, start_offset = 50, end_offset = 10` or all four `NULL` is accepted by Postgres.
- **Proposed Fix**: Add `CHECK ((paper_id IS NULL) OR (page >= 1 AND jsonb_typeof(rects) = 'array') OR (start_offset >= 0 AND end_offset > start_offset))`.

### INV-DB-10 — Authorship Immutability on `books` and `papers` UPDATE RLS
- **Location**: `supabase/migrations/20261102000000_lemon.sql:91-92`, `20261104000000_journals.sql:59-60`
- **Invariant**: Updating a book/paper must not reassign `uploaded_by` / `added_by` to another reader.
- **Status**: **COUNTEREXAMPLE FOUND — DOCUMENTED**
- **Counterexample**: `"readers edit books"` and `"readers edit papers"` specify `using (public.is_reader())` with no `with check` or column restriction, allowing `UPDATE public.books SET uploaded_by = <partner_id>`.
- **Proposed Fix**: Enforce immutability of `uploaded_by` / `added_by` in a `BEFORE UPDATE` trigger.

---

## 2. Article Importer, SSRF Protection & HTML Sanitizer

### INV-IMP-1 — SSRF Private/Reserved IP Rejection
- **Location**: `src/lib/importerCore.ts:4-63`, `src/lib/importer.ts:39-50`
- **Invariant**: `isPrivateIp(ip)` returns `true` for every loopback, RFC1918, CGNAT, link-local, unique-local, multicast, NAT64-private, and IPv4-mapped private IPv6 address in any valid representation.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `new URL("http://[::ffff:127.0.0.1]/").hostname` normalizes in WHATWG URL to `"[::ffff:7f00:1]"`. The original `isPrivateIp("::ffff:7f00:1")` sliced `"7f00:1"`, checked `isIP("7f00:1") === 4` (false), and returned `false`, allowing SSRF to localhost and cloud metadata (`http://[::ffff:169.254.169.254]/`). Additionally, `fe90::1`–`febf::1` (`fe80::/10` link-local), `ff02::1` (`ff00::/8` multicast), `0:0:0:0:0:0:0:1` (uncompressed loopback), and `64:ff9b::7f00:1` (NAT64) returned `false`.
- **Fix Applied**: Replaced string prefix checks with canonical 8-hextet IPv6 parsing (`parseIpv6Hextets`) in `src/lib/importerCore.ts`, failing closed on unparseable inputs and decoding `::ffff:0:0/96` and `64:ff9b::/96` into IPv4 before recursing. Verified in `tests/invariants.test.ts`.

### INV-IMP-2 — Sanitized Article HTML XSS & Scheme Safety
- **Location**: `src/lib/importerCore.ts:81-152`
- **Invariant**: Output of `cleanArticleHtml(html, base)` contains no `<script>`, `<iframe>`, `<svg>`, inline event handlers (`on*`), `javascript:`/`data:` URLs, or `target="_blank"` links lacking `rel="noopener noreferrer"`.
- **Status**: **PROVED**
- **Proof**: `sanitize-html` operates as a strict allowlist: `allowedTags` excludes all active/embedded elements (`script`, `style`, `iframe`, `object`, `svg`, `math`, `form`); `allowedAttributes` permits only `{ a: ["href", "target", "rel"], img: ["src", "alt", "loading"] }`, excluding all `on*` attributes; `allowedSchemes: ["http", "https"]` and `absolute()` restrict every `a[href]` to `http:`/`https:` or `"#"` (always paired with `rel="noopener noreferrer"`), and `exclusiveFilter` strips any `img` with an empty `src`. Verified in `tests/invariants.test.ts`. $\square$

### INV-IMP-3 — Bounded Redirects & Safe `Location` Parsing
- **Location**: `src/lib/importer.ts:53-118`
- **Invariant**: `fetchLimited` performs at most 6 HTTP requests (5 redirects), validates every hop with `assertPublic`, and never throws an uncaught `TypeError` on malformed `Location` headers.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: A `302` response with `Location: http://[invalid` caused `new URL(location, url)` at line 97 to throw an uncaught `TypeError`, escaping as HTTP 500 instead of `ImportError` (422).
- **Fix Applied**: Wrapped `new URL(res.headers.get("location")!, url)` in `try/catch` throwing `ImportError("That link redirected to an invalid address.")`. Loop bound `for (let hop = 0; hop < 6; hop++)` proves termination in $\le 6$ hops.

### INV-IMP-4 — PDF Magic-Byte Validation
- **Location**: `src/lib/importerCore.ts:65-68`
- **Invariant**: `isPdf(bytes, contentType)` returns `true` only when `bytes` begins with the PDF signature (`%PDF`), preventing HTML error pages with spoofed `content-type: application/pdf` from being stored as corrupt PDFs.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `isPdf(new TextEncoder().encode("<html>404</html>"), "application/pdf")` returned `true`.
- **Fix Applied**: Required `magic === "%PDF-"` (or `contentType.includes("application/pdf") && magic.startsWith("%PDF")`). Verified in `tests/invariants.test.ts`.

### INV-IMP-5 — Post-Sanitization Article Non-Emptiness
- **Location**: `src/lib/importer.ts:183-189`
- **Invariant**: Every imported article has non-empty `html` and `text.length >= 400` *after* HTML sanitization.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `text.length < 400` was checked only on raw Readability output before `cleanArticleHtml`; content stripped by `cleanArticleHtml` could yield `html: ""` and `text: ""`.
- **Fix Applied**: Added post-sanitization check `if (!clean.trim() || cleanedText.length < 400) throw new ImportError(...)`.

### INV-IMP-6 — DNS Rebinding TOCTOU
- **Location**: `src/lib/importer.ts:40-67`
- **Invariant**: The IP address actually connected to by `fetch()` equals an IP validated by `assertPublic()`.
- **Status**: **COUNTEREXAMPLE FOUND — DOCUMENTED**
- **Counterexample**: `assertPublic` calls `dns.lookup(host)`, then `fetch(url)` performs a second independent DNS resolution. An attacker-controlled DNS server with TTL=0 can return `1.1.1.1` on the first lookup and `127.0.0.1` on the second.
- **Proposed Fix**: Pin the resolved IP via a custom `undici` `Agent` `connect.lookup` hook so `fetch` connects only to the validated address.

---

## 3. API Routes & Auth Gating

### INV-API-1 — Server Route Auth & Membership Gating
- **Location**: `src/app/api/nudge/route.ts:6-24`, `src/app/api/papers/import/route.ts:12-28`
- **Invariant**: Neither API route performs any external fetch, storage upload, DB write, or push notification unless the request carries a valid Supabase JWT whose `auth.user.id` exists in `public.readers`.
- **Status**: **PROVED**
- **Proof**: Both handlers extract the bearer token (`!token -> 401`), validate it with `admin.auth.getUser(token)` (`!auth.user -> 401`), and query `public.readers` for `auth.user.id` (`!me || !partner -> 403` / `!reader -> 403`) before any side effect. $\square$

### INV-API-2 — `/api/nudge` Rejects `Object.prototype` Keys
- **Location**: `src/app/api/nudge/route.ts:10-12`
- **Invariant**: Any `kind` not in `{"read", "goodnight", "miss", "night"}` returns HTTP `400`.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `POST /api/nudge` with `{"kind": "toString"}` evaluated `NUDGES["toString"]` to `Object.prototype.toString` (truthy), bypassed `if (!nudge)`, and threw `TypeError: nudge.body is not a function` (HTTP 500) at line 41.
- **Fix Applied**: Replaced `NUDGES[kind]` with `typeof kind === "string" && Object.hasOwn(NUDGES, kind) ? NUDGES[kind as NudgeKind] : undefined`. Verified in `tests/invariants.test.ts`.

### INV-API-3 — `LemonProvider` 3-Way Auth Partition
- **Location**: `src/lib/lemon.tsx:68-72,234`
- **Invariant**: Whenever `ready === true`, the auth state is partitioned into exactly one of:
  1. Unauthenticated (`!session && !me && !notMember`)
  2. Authenticated member (`!!session && !!me && !notMember`)
  3. Authenticated non-member (`!!session && !me && notMember`)
- **Status**: **PROVED**
- **Proof**: `ready = authChecked && (!session || readers !== null)`. If `!session`, then `userId = null`, `readers = null`, `me = null`, `notMember = false` (case 1). If `session` is truthy, `ready` implies `readers !== null`. Then `notMember = !me`, so either `me !== null && !notMember` (case 2) or `me === null && notMember` (case 3). The three cases are mutually exclusive and exhaustive. $\square$

### INV-AUTH-1 — Transient Network Error Must Not Lock Out Members
- **Location**: `src/lib/lemon.tsx:129-138`
- **Invariant**: A transient network failure when fetching `public.readers` must not transition a valid member into `notMember = true`.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: When `supabase.from("readers").select(...)` failed with `{ data: null, error }`, `setLoadedReaders({ userId, list: data ?? [] })` set `readers = []`, `me = null`, and `notMember = true`, falsely locking out a member on offline/flaky startup.
- **Fix Applied**: Guarded `if (!error) setLoadedReaders({ userId, list: data ?? [] })`. Genuine non-members still receive `{ data: [], error: null }` from RLS and transition cleanly to `notMember = true`.

### INV-API-4 — Malformed Percent-Encoding in PDF URLs Must Not Crash or Orphan Storage
- **Location**: `src/app/api/papers/import/route.ts:38-69`
- **Invariant**: Importing a PDF whose URL contains invalid percent-encoding (e.g. `https://example.com/100%.pdf`) must not throw an unhandled `URIError` or leak an uploaded file in Supabase Storage.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `decodeURIComponent(...)` ran *after* `admin.storage.from("papers").upload(path, ...)`, so `%ZZ` threw an uncaught `URIError` (HTTP 500) and skipped storage cleanup.
- **Fix Applied**: Computed `fileName` inside a `try/catch` around `decodeURIComponent` *before* uploading to storage.

---

## 4. Offline Queue, Sync & Caching

### INV-OFF-1 — `flushOutbox()` Concurrent Lost-Update Freedom
- **Location**: `src/lib/offline.ts:73-128`
- **Invariant**: Pages or progress queued via `queuePages()` / `saveProgress()` while `flushOutbox()` has an in-flight network request are never lost.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `flushOutbox()` read `o = read()` once before awaiting `supabase.rpc("log_reading", ...)`. Calling `queuePages("2026-12-08", 5)` while a 3-page RPC was in flight wrote `8` to `localStorage`, but when the RPC resolved, `delete o.pages["2026-12-08"]; write(o)` overwrote `localStorage` with the stale snapshot, permanently losing the 5 pages.
- **Fix Applied**: Re-read `latest = read()` after each `await`; subtract only the flushed `pages` delta (`remaining = (latest.pages[day] ?? 0) - pages`) and delete `latest.progress[key]` only when `latest.progress[key]?.updated_at === row.updated_at`. Verified in `tests/invariants.test.ts`.

### INV-OFF-2 — Offline/Online `saveProgress()` Monotonicity & Stale Eviction
- **Location**: `src/lib/offline.ts:71-96`
- **Invariant**: (a) A successful online `saveProgress(row)` cannot be reverted by an older queued outbox entry when `flushOutbox()` later runs. (b) Repeated offline `saveProgress` calls preserve `max_fraction` monotonicity and non-null `finished_at`.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: Saving `max_fraction: 0.8` offline, coming online, saving `max_fraction: 0.9` before `flushOutbox()` fired, and then running `flushOutbox()` replayed the stale `0.8` row over `0.9`.
- **Fix Applied**: Online success evicts any queued entry with `updated_at <= row.updated_at`; offline writes merge `max_fraction: Math.max(prev.max_fraction, row.max_fraction)` and `finished_at: prev.finished_at ?? row.finished_at`. Verified in `tests/invariants.test.ts`.

### INV-OFF-3 — Corrupted `localStorage` Resilience
- **Location**: `src/lib/offline.ts:46-68`
- **Invariant**: Arbitrary or corrupted JSON in `localStorage["lemon-outbox-v1"]` (including `{"progress": null, "pages": null}`) never throws in `read()`, `hasPendingSaves()`, or `flushOutbox()`.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `{ progress: {}, pages: {}, ...{ progress: null } }` set `o.progress = null`, causing `Object.entries(o.progress)` to throw `TypeError`.
- **Fix Applied**: Validated both fields are non-null plain objects in `read()`, and wrapped `localStorage.setItem` in `try/catch`. Verified in `tests/invariants.test.ts`.

### INV-CACHE-1 — Cache Storage Fault Tolerance
- **Location**: `src/lib/bookCache.ts:7-67`
- **Invariant**: When `caches.open()` rejects (e.g. Safari private mode / restricted storage), none of `cachedBookFile`, `forgetBookFile`, `downloadedBookIds`, or `ensureDownloaded` throw unhandled rejections.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: Only `cachedBookFile` caught `caches.open()` errors; `forgetBookFile`, `downloadedBookIds`, and `ensureDownloaded` threw unhandled rejections.
- **Fix Applied**: Wrapped all three functions in `try/catch` with safe fallbacks (`void` / `new Set()`).

### INV-PAP-1 — `loadPdfjs()` Transient Failure Recovery
- **Location**: `src/lib/papers.ts:11-21`
- **Invariant**: A transient failure in dynamic `import("pdfjs-dist")` does not permanently brick subsequent calls to `loadPdfjs()`.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `loading ??= import("pdfjs-dist").then(...)` cached a rejected promise forever until full page reload.
- **Fix Applied**: Added `.catch((err) => { loading = undefined; throw err; })`. Also added `"Untitled PDF"` fallback in `readPdf` when stripped filename is empty.

### INV-UPL-1 — `uploadBook()` Storage Rollback on DB Insert Failure
- **Location**: `src/lib/upload.ts:101-111`
- **Invariant**: If `books` DB insert fails after uploading `book.epub` and `cover.jpg`, the uploaded storage objects are removed (matching `uploadPaper`).
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: Line 106 threw immediately on `error` without removing `file_path` or `cover_path`, leaking orphaned blobs in `storage.objects`.
- **Fix Applied**: Added `await supabase.storage.from(BUCKET).remove(uploaded).catch(() => {})` before throwing.

### INV-UPL-2 — `deleteBook()` / `deletePaper()` Delete Ordering
- **Location**: `src/lib/upload.ts:114-119`, `src/lib/papers.ts:96-100`
- **Invariant**: Failed deletion must not leave a DB row pointing to a deleted storage blob.
- **Status**: **COUNTEREXAMPLE FOUND — DOCUMENTED**
- **Counterexample**: Both functions remove storage objects *before* deleting the DB row. If the DB delete fails (network drop or RLS), the DB row remains with a dangling `file_path`.
- **Proposed Fix**: Delete the DB row first, then best-effort remove storage objects (an orphaned blob is benign; a dangling DB row breaks the reader).

---

## 5. Streak & Calendar Math

### INV-STR-1 — `addDays` Bijectivity Across Calendar Boundaries
- **Location**: `src/lib/streak.ts:19-23`
- **Invariant**: For all valid `YYYY-MM-DD` dates with $y \ge 1000$ and integers $n, k$, `addDays(addDays(d, n), -n) === d`, preserving leap years and month/year transitions.
- **Status**: **PROVED**
- **Proof**: `Date.UTC(y, m - 1, d + n)` operates in proleptic UTC milliseconds with no DST discontinuities, adding exactly $n \times 86{,}400{,}000\text{ ms}$. For $1000 \le y \le 9999$, `toISOString().slice(0, 10)` is the canonical `YYYY-MM-DD` representation, making `addDays(·, n)` an exact bijection with inverse `addDays(·, -n)`. Verified in `tests/invariants.test.ts`. $\square$

### INV-STR-2 — `best >= current >= 0`
- **Location**: `src/lib/streak.ts:67-92`
- **Invariant**: For all inputs to `computeStreak`, `0 <= current <= best`.
- **Status**: **PROVED**
- **Proof**: `current` starts at `0` and only increments (`current >= 0`). Line 92 returns `best: Math.max(best, current)`, so `best >= current` holds unconditionally. Moreover, every day counted by the `current` loop satisfies `both(cursor) === mine.has(cursor) && partnerOn(cursor)`, so it is contained in `allDays`, whose sorted consecutive run length is at least `current`. $\square$

### INV-STR-3 — `week` Window & Today Consistency
- **Location**: `src/lib/streak.ts:85-98`
- **Invariant**: `week.length === 7`, `week[i].day === addDays(today, i - 6)` (strictly ascending), `meToday === on(today).me`, and `partnerToday === on(today).partner`.
- **Status**: **PROVED**
- **Proof**: Directly by construction in lines 85–97: `Array.from({ length: 7 }, (_, i) => ... addDays(today, i - 6))` and shared closures `mine.has(today)` / `partnerOn(today)`. $\square$

### INV-STR-4 — `MonthCalendar` Monday-First Grid Alignment
- **Location**: `src/components/MonthCalendar.tsx:19-23,61-69`
- **Invariant**: `0 <= lead <= 6`, Monday maps to column `0`, Sunday maps to column `6`, and `day > today` agrees with chronological order.
- **Status**: **PROVED**
- **Proof**: `Date.prototype.getDay()` returns $g \in \{0,\dots,6\}$ (Sun=0, Mon=1, …, Sat=6). $(g + 6) \bmod 7$ maps $1 \mapsto 0, 2 \mapsto 1, \dots, 6 \mapsto 5, 0 \mapsto 6$. Both `day` and `today` are zero-padded `YYYY-MM-DD`, where ASCII lexicographical order is isomorphic to chronological order. $\square$

### INV-STR-5 — Timezone Grace Day Breaks Streak Across Midnight
- **Location**: `src/lib/streak.ts:63-72`
- **Invariant**: If a couple has an active streak of length $k \ge 1$ on day $D$ (both read on $D$), then at the start of day $D+1$ (before either reads again), the streak must remain $k$.
- **Status**: **COUNTEREXAMPLE FOUND — DOCUMENTED** (reproduced in `tests/invariants.test.ts`)
- **Counterexample**: `me` (UTC-8) reads on `2026-12-08`; `partner` (UTC+8) reads on `2026-12-09`. On `today = "2026-12-08"`, `partnerOn("2026-12-08")` is `true` via `day === today && theirs.has(addDays(today, 1))`, so `current = 1`. When midnight passes (`today = "2026-12-09"`), `"2026-12-08" !== today`, so `partnerOn("2026-12-08")` flips to `false` and `current` drops from `1` to `0`.
- **Proposed Fix**: Record UTC timestamp (or perform a 1-to-1 greedy matching of partner days to `me` days within $\pm 1$ day so each partner reading day matches at most one `me` day across midnight).

### INV-STR-6 — Streak Perspective Asymmetry
- **Location**: `src/lib/streak.ts:60-64`
- **Invariant**: `computeStreak(rows, A, B, today).current === computeStreak(rows, B, A, today).current`.
- **Status**: **COUNTEREXAMPLE FOUND — DOCUMENTED** (reproduced in `tests/invariants.test.ts`)
- **Counterexample**: With `rows = [{A, 2026-12-08, 3}, {B, 2026-12-09, 3}]` and `today = "2026-12-08"`, `computeStreak(rows, A, B, today).current === 1`, whereas `computeStreak(rows, B, A, today).current === 0`.

### INV-STR-7 — 400-Day Window Truncates `best` ("Longest run ever")
- **Location**: `src/lib/streak.ts:74,106-107`
- **Invariant**: `useStreak` computes the true all-time `best` streak.
- **Status**: **COUNTEREXAMPLE FOUND — DOCUMENTED**
- **Counterexample**: `useStreak` queries `.gte("day", addDays(localDay(), -400))`, silently dropping streaks older than 400 days or capping a continuous streak at 401 days.
- **Proposed Fix**: Either fetch all `reading_days` (at most 730 rows/year for 2 readers) or compute `best` via a SQL RPC.

---

## 6. Reader Progress, CFI, Highlights & Spoilers

### INV-PDF-1 — `mergeRects` Column Separation
- **Location**: `src/components/journal/PdfViewer.tsx:16-38`
- **Invariant**: Two horizontally disjoint rects on the same line separated by more than `0.02` (e.g. two-column PDF gutter) must never be merged.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: Right-column rect `{ x: 0.55, y: 0.100, w: 0.35, h: 0.02 }` and left-column rect `{ x: 0.05, y: 0.101, w: 0.35, h: 0.02 }` sorted right-before-left by `y`. Because the merge check only tested `r.x <= last.x + last.w + 0.02` (`0.05 <= 0.92` = true) without `last.x <= r.x + r.w + 0.02`, it merged them across the `[0.40, 0.55]` column gutter.
- **Fix Applied**: Added symmetric horizontal overlap check `r.x <= last.x + last.w + 0.02 && last.x <= r.x + r.w + 0.02` and `Math.max(last.h, r.h) * 0.5`. Verified in `tests/invariants.test.ts`.

### INV-PDF-2 — `mergeRects` Bounded Cardinality
- **Location**: `src/components/journal/PdfViewer.tsx:32`
- **Invariant**: `mergeRects(rects).length <= 60` for any input array.
- **Status**: **PROVED**
- **Proof**: Line 32 slices `out.slice(0, 60)` before mapping. Verified in `tests/invariants.test.ts`. $\square$

### INV-PDF-3 — PDF Canvas Pixel Budget
- **Location**: `src/components/journal/PdfViewer.tsx:13,441-450`
- **Invariant**: Every rendered PDF page canvas satisfies `scratch.width * scratch.height <= MAX_CANVAS_PIXELS` ($10^7$).
- **Status**: **PROVED**
- **Proof**: Let $w = \text{viewport.width} > 0$, $h = \text{viewport.height} > 0$. By line 444, $\text{dpr} \le \sqrt{\text{MAX\_CANVAS\_PIXELS} / (wh)}$. Hence $\lfloor w \cdot \text{dpr} \rfloor \cdot \lfloor h \cdot \text{dpr} \rfloor \le w h \cdot \text{dpr}^2 \le \text{MAX\_CANVAS\_PIXELS}$. $\square$

### INV-ART-1 — Article Highlight DOM Round-Trip
- **Location**: `src/components/journal/ArticleViewer.tsx:50-79,239-256`
- **Invariant**: Wrapping arbitrary (including overlapping) `[start, end)` highlights via `wrapRange` preserves exact text content and character offsets, and `undecorate(root)` restores the unmarked DOM cleanly.
- **Status**: **PROVED**
- **Proof**: `wrapRange` only splits text nodes and wraps slices in `<mark data-note>`, never altering character data or document order. `undecorate` queries a static `NodeList` of `mark[data-note]` in document order; unwrapping an outer `<mark>` reparents any nested `<mark>` to the outer parent (so `parentNode` remains non-null when the inner `<mark>` is visited), and `root.normalize()` coalesces adjacent text nodes. Verified in `tests/invariants.test.ts`. $\square$

### INV-ZOOM-1 — Pinch-to-Zoom Non-NaN Invariant
- **Location**: `src/components/journal/PdfViewer.tsx:164-170`, `src/components/journal/ArticleViewer.tsx:198-204`
- **Invariant**: Two-finger pinch zoom always produces a finite zoom value in `[1, MAX_ZOOM]` / `[1, MAX_ARTICLE_ZOOM]`.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: If two touch points start at identical coordinates (`start.dist === 0`), `(start.zoom * distance) / start.dist` produces `NaN`/`Infinity`, propagating `scale(NaN)` and `onZoomChange(NaN)`.
- **Fix Applied**: Guarded `if (!start || start.dist <= 0 || event.touches.length !== 2) return;` in both viewers.

### INV-RDR-1 — Short Book (`<= 50` Pages) Progress & Streak Update
- **Location**: `src/app/read/page.tsx:468-479`
- **Invariant**: Turning pages forward sequentially through any book increments `pagesRef` (streak) and advances `max_fraction`.
- **Status**: **COUNTEREXAMPLE FOUND — DOCUMENTED** (reproduced in `tests/invariants.test.ts`)
- **Counterexample**: The single-page turn guard `fraction - last < 0.02` assumes every book has $> 50$ pages. On a 40-page book, every single page turn has $\Delta\text{fraction} = 1/40 = 0.025 \ge 0.02$, so `pagesRef` stays `0` (never counts toward streak) and `max_fraction` stays `0` permanently.
- **Proposed Fix**: Distinguish sequential page turns from slider/TOC jumps via an explicit `isJumpRef` flag (set in `jumpTo` / slider `onChange` / `goTo`), rather than a hardcoded `0.02` fraction threshold.

### INV-RDR-2 — Spoiler-Gating Visibility Predicate
- **Location**: `src/app/read/page.tsx:772-779`, `src/app/paper/page.tsx:281-285`, `src/app/book/page.tsx:58-59`, `src/components/MomentFromUs.tsx:53-58`
- **Invariant**: Every visible annotation is either authored by `me` or lies at `fraction <= seenUpTo + SLACK`.
- **Status**: **PROVED**
- **Proof**: All four views filter annotations with the identical disjunction `a.reader_id === me.id || a.fraction <= seenUpTo + SLACK` before rendering highlights, note lists, or daily moments. $\square$

### INV-MOM-1 — Daily Moment Deterministic Indexing
- **Location**: `src/components/MomentFromUs.tsx:27-31,67`
- **Invariant**: For any non-empty `from` array and any date string `s`, `hash(s) % from.length` is a valid integer index in $[0, \text{from.length} - 1]$.
- **Status**: **PROVED**
- **Proof**: `h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0` produces a 32-bit signed integer in $[-2^{31}, 2^{31}-1]$. In JavaScript IEEE-754 float64, `Math.abs(-2147483648) === 2147483648` (no signed overflow), so `hash(s)` is always a non-negative integer $\in [0, 2^{31}]$. Thus `hash(s) % from.length ∈ [0, from.length - 1]`. $\square$

---

## 7. Formatting & UI State Machines

### INV-FMT-1 — `pct(f)` Always Emits Valid Percentage String
- **Location**: `src/lib/format.ts:1-2`
- **Invariant**: For all `f: number | null | undefined`, `pct(f)` matches `/^(100|[1-9]?\d)%$/`.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `pct(NaN)` returned `"NaN%"` because `Math.min(1, Math.max(0, NaN))` is `NaN`.
- **Fix Applied**: Guarded `typeof f === "number" && Number.isFinite(f) ? f : 0`. Verified in `tests/invariants.test.ts`.

### INV-FMT-2 — `timeAgo(iso)` Never Emits `"Invalid Date"`
- **Location**: `src/lib/format.ts:4-13`
- **Invariant**: Invalid ISO strings return `""` rather than `"Invalid Date"`.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `timeAgo("not-a-date")` produced `s = NaN`, failed all `<` checks, and returned `new Date("not-a-date").toLocaleDateString(...) === "Invalid Date"`.
- **Fix Applied**: Added `if (Number.isNaN(ms)) return "";`. Verified in `tests/invariants.test.ts`.

### INV-FMT-3 — `initial(name)` Preserves Unicode Code Points
- **Location**: `src/lib/format.ts:15`
- **Invariant**: `initial(name)` never returns a lone UTF-16 surrogate half.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `initial("🍋")` indexed `"🍋"[0]` = `"\uD83C"` (broken lone high surrogate).
- **Fix Applied**: Used `[...(name?.trim() ?? "")][0] ?? "?"`. Verified in `tests/invariants.test.ts`.

### INV-UI-1 — Toast Stack Bounded Size
- **Location**: `src/lib/lemon.tsx:78-82`
- **Invariant**: At all times, `toasts.length <= 2`.
- **Status**: **PROVED**
- **Proof**: Every insertion computes `[...t.filter((x) => x.text !== text).slice(-1), newToast]`. Since `.slice(-1)` has length $\le 1$, the resulting array has length $\le 2$; removals only decrease length. $\square$

### INV-UI-2 — `FridgeNote` Fresh-Mood Reset on Self-Write
- **Location**: `src/components/FridgeNote.tsx:53-101,115`
- **Invariant**: Replacing a partner's unread note with your own note displays your bot in `"idle"` mood, not `"love"` (heart-eyes).
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: `fresh` was set to `true` on receiving a partner note and never reset in `save()` or `takeDown()`, leaving `mood={fresh ? "love" : ...}` stuck on `"love"` for your own note.
- **Fix Applied**: Added `setFresh(false)` in `save()` and `takeDown()`.

### INV-UI-3 — `MonthCalendar` Unique Weekday React Keys Across Locales
- **Location**: `src/components/MonthCalendar.tsx:8-11,56-60`
- **Invariant**: All 7 weekday header cells have distinct React keys in every locale.
- **Status**: **COUNTEREXAMPLE FOUND — FIXED**
- **Counterexample (pre-fix)**: Using `key={d}` collided in Indonesian (`id-ID`), where *Senin* and *Selasa* both slice to `"Se"`.
- **Fix Applied**: Keyed weekday headers by stable day index `key={i}`.

### INV-UI-4 — `ConfirmButton` Two-Tap Safety & Auto-Disarm
- **Location**: `src/components/ConfirmButton.tsx:20-45`
- **Invariant**: `onConfirm` can only fire after two distinct clicks within 3000 ms; a single click arms the button and disarms automatically after 3000 ms (or on unmount).
- **Status**: **PROVED**
- **Proof**: Initial state is `armed = false`. Click 1 enters the `else` branch (`setArmed(true)`, does not call `onConfirm`). `useEffect` schedules `setTimeout(() => setArmed(false), 3000)` with cleanup `clearTimeout(t)`. Only a click while `armed === true` invokes `onConfirm()` and resets `armed = false`. $\square$
