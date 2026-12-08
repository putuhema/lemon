# Bug History Property-Based Tests

Every bug fix ever committed in the Lemon repository's git history (all 23 commits audited from `9ccaab5` through `7308e85`) is mapped to executable `fast-check` property-based tests in [`tests/bug-history.property.test.ts`](./bug-history.property.test.ts).

Run the suite with:

```bash
npm test
```

## Summary

- **Total commits in git history**: 23 (`9ccaab5` .. `7308e85`)
- **Bug-fix commits (dedicated + embedded fixes)**: 10
- **Pure feature / initial commits (no bug fix)**: 13
- **Test file**: `tests/bug-history.property.test.ts` (23 tests across 10 `describe` blocks, powered by `vitest` + `fast-check`)

## Bug-Fix Commit Mapping

| # | Commit | Commit Message | Bug / Defect Fixed | General Invariant Tested | Production Code Exercised | Test Block (`tests/bug-history.property.test.ts`) |
|---|---|---|---|---|---|---|
| 1 | `24db1b7` | *Add glass UI, reading streak, and simpler text* | Partner's live book sometimes missing after a reconnect because Supabase Realtime presence can hold multiple entries per reader and `[0]` picked a stale entry. | `pickLatestPresence` always selects the entry with maximum `at ?? 0`, is permutation-invariant for distinct timestamps, never mutates input, and returns `null` iff empty. | `pickLatestPresence` in `src/lib/lemon.tsx` | `24db1b7 — Partner live presence after reconnect (pickLatestPresence)` (3 tests) |
| 2 | `62c45ac` | *Add dark mode, move profile to the nav, and make deleting easy* | (a) Dark mode flash on load & reader theme mismatch; (b) EPUB book page turning white in dark mode; (c) Text sheet selected outline clipped by sheet edge; (d) Accidental single-tap deletion. | (a) `resolveDark`, `THEME_SCRIPT`, and `applyTheme` agree for every `(pref, systemDark)` and apply `.dark` synchronously; `resolveInitialPrefs` defaults to `"night"` when dark & unsaved; (b) `bookCSS` always emits `color-scheme: light` and transparent backgrounds for all `(theme, size, font)` and `hostRef` keeps `colorScheme: "light"`; (c) `optionOutlineShadow` always emits `inset` shadows; (d) `stepConfirm` never confirms on a single tap and always disarms on timeout. | `resolveDark`, `applyTheme`, `THEME_SCRIPT` (`src/lib/theme.ts`); `resolveInitialPrefs`, `bookCSS`, `optionOutlineShadow` (`src/lib/readerStyle.ts`); `stepConfirm` (`src/components/ConfirmButton.tsx`); `src/app/read/page.tsx` | `62c45ac — Dark mode, reader transparency, inset outlines, confirm delete` (5 tests) |
| 3 | `be25fcb` | *Open books faster and stop redrawing highlights on every page turn* | `visible` annotations array changed reference on every page turn as `seenUpTo` moved, causing all EPUB highlights to be deleted and redrawn on every page turn; book cache lookup waited for metadata. | `visibleAnnotationsKey` is strictly invariant across any two `seenUpTo` values that do not cross a partner note's unlock threshold, changes whenever a partner note unlocks, and strictly enforces the spoiler guard; `loadBookFile` resolves from pre-started cache hit without network download. | `visibleAnnotations`, `visibleAnnotationsKey`, `SPOILER_SLACK` (`src/lib/readerStyle.ts`); `loadBookFile` (`src/lib/bookCache.ts`) | `be25fcb — Stable highlight redraw key & cache-first book loading` (2 tests) |
| 4 | `afc293c` | *Keep the reader's bottom bar dark and move the highlight bar to the top on Android* | Android colored its system bottom bar from the page behind the reader, showing a cream strip under a dark book page. | `applyReaderChromeBg` paints `html`, `body`, and `meta[name="theme-color"]` to `theme.bg` for any sequence of theme switches, and its cleanup always restores `""` and `barColor()`. | `applyReaderChromeBg` (`src/lib/readerStyle.ts`) | `afc293c — Reader chrome background sync and cleanup (applyReaderChromeBg)` (1 test) |
| 5 | `448cdd5` | *Stop the double splash on Android and fit the loading screens to dark mode* | App splash immediately showed `/icons/icon-192.png` (opaque light square), looking like a second splash after Android's launch splash and clashing with dark mode. | `LemonMark` SVG has no opaque `<rect>` background; `.splash-mark` delays fade-in with `both` fill-mode; no loading screen (`Gate.tsx`, `read/page.tsx`, `paper/page.tsx`) uses `/icons/icon-192.png`. | `src/components/LemonMark.tsx`, `src/app/globals.css`, `src/components/Gate.tsx`, `src/app/read/page.tsx`, `src/app/paper/page.tsx` | `448cdd5 — No double splash on Android & transparent dark-mode LemonMark` (1 test) |
| 6 | `d2b1c6b` | *Move the highlight bar back to the bottom on Android* | Top placement of selection actions on Android (from `afc293c`) was awkward to reach with a thumb. | Selection action bar has no Android UA branching or `drop-in` animation and stays anchored to `bottom: calc(env(safe-area-inset-bottom) + 12px)` with `sheet-in` on all devices. | `src/app/read/page.tsx`, `src/app/globals.css` | `d2b1c6b — Selection action bar always stays at the bottom on every device` (1 test) |
| 7 | `d3481da` | *Make page turns smooth on high refresh rate screens* | `foliate-js` animated page turns via JS `scrollLeft` frames (janky when busy and capped at 60fps in Safari on 120Hz displays). | `scripts/patch-foliate.mjs` is strictly idempotent across `k >= 1` runs; injected `slide` jumps scroll immediately and animates `translateX/Y(delta)` to `none` (no-op when `delta === 0`); `stopSlide` cancels active animations and adjusts `container[prop]` by `-t` on mid-turn touch. | `scripts/patch-foliate.mjs` | `d3481da — Foliate GPU page-turn patch idempotency and slide/stopSlide math` (2 tests) |
| 8 | `af24c62` | *Add a Journals section for papers and articles, next to Books* | Hidden Next.js reader page could retain selection/sheets and save a highlight; server-side URL import must block private/internal networks (SSRF) and sanitize untrusted article HTML (XSS). | `resetPaperOverlays` clears all ephemeral UI state; `nextPaperSelection` preserves selection while composer is open; `isPrivateIp` blocks all RFC1918/loopback/CGNAT/link-local/multicast/ULA/IPv4-mapped IPv6 ranges while allowing public IPv4; `cleanArticleHtml` strips `<script>`, `<iframe>`, `javascript:`, and `on*` handlers and hardens `<a>` links; `isPdf` & `withoutSiteSuffix` handle arbitrary inputs. | `resetPaperOverlays`, `nextPaperSelection` (`src/lib/readerStyle.ts`); `isPrivateIp`, `cleanArticleHtml`, `isPdf`, `withoutSiteSuffix` (`src/lib/importer.ts`) | `af24c62 — Hidden reader overlay reset, SSRF private-IP blocking, and article sanitization` (4 tests) |
| 9 | `7a0ef76` | *Stop the bottom nav shifting when sliding over to Journals* | Sliding the Books/Journals shelves caused horizontal overflow on `<main>`, shifting the viewport and bottom nav. (Paired with `149d5fb` edge-safe swipe recognition.) | Reading page `<main>` applies `overflow-x-clip`; `resolveSwipeTab` ignores browser edge swipes (`< 24px` or `> width - 24px`), slow (`>= 600ms`), short (`|dx| < 60`), vertical (`|dx| < |dy| * 1.8`), and same-tab swipes, switching deterministically otherwise. | `src/app/reading/page.tsx`; `resolveSwipeTab` (`src/lib/swipe.ts`) | `7a0ef76 — Reading page overflow-x-clip & edge-safe horizontal swipe` (2 tests) |
| 10 | `7308e85` | *Make the lemon bots face you on phones and act out their moods* | Without a mouse to follow on phones, bots rested in the library's turned pose staring at the top left; still and reduced-motion bots kept the resting turn; mood routines needed bounded gazes and reduced-motion respect. | `buildBotOptions` never sets `followPointer: true` or `lookAt: null` when `hover === false`; always sets `view = FACE_FRONT` when `!live || reducedMotion`; `isLiveBot` is always `true` for busy moods regardless of size; `routine` yields finite positive `ms` and bounded `[-1, 1]` gazes, 1 page turn per 18-beat reading cycle, and 0 beats for non-busy moods. | `buildBotOptions`, `isLiveBot`, `routine`, `FRONT`, `FACE_FRONT`, `BUSY`, `LIVE_FROM` (`src/components/BotHead.tsx`) | `7308e85 — BotHead faces forward on phones, respects reduced motion, and runs valid mood routines` (2 tests) |

## Non-Bug-Fix Commits Audited (13 / 23)

All remaining commits in `git log` were inspected and confirmed to be initial setup or pure feature additions with no bug fixes:

- `9ccaab5` — Initial commit from Create Next App
- `506e4ee` — Build Lemon: a private ebook reader for two
- `d190787` — Add Zest and Bloom companion bots, drop shadows
- `2bb2604` — Add continue reading, chapter-one start, Our book page, and bookmarks
- `87adae6` — Add offline support and polish batch
- `c0afee5` — Add haptic feedback
- `5bcbe55` — Bring the bots into the book, and add quote cards
- `15c1f81` — Add a /features page that shows off everything Lemon does
- `b05ce7a` — Add a note on the fridge to the top of both shelves
- `1583b8a` — Make Home a calm calendar and move the shelves into Reading
- `c04a88d` — Add "Right now" and "A moment from us" to Home
- `149d5fb` — Swipe left or right on Reading to switch between Books and Journals *(edge-safe swipe logic also property-tested alongside `7a0ef76`)*
- `e7da80f` — Draw the companion bots with Open Bot Avatar, as lemons
