"use client";

// Keep full sentences intact (Kokoro's limit is ~510 phonemes ≈ 450+ chars).
// Only subdivide extraordinarily long sentences (> 420 chars).
const MAX_CHUNK_CHARS = 420;

const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "mt",
  "sgt", "col", "gen", "lt", "capt", "maj", "rev", "hon", "pres", "gov", "sen", "rep",
  "etc", "vs", "eg", "ie", "fig", "no", "vol", "ch", "p", "pp", "co", "inc", "ltd", "dept", "est",
  "jan", "feb", "mar", "apr", "aug", "sep", "sept", "oct", "nov", "dec",
  "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun",
]);

/** True if the period at `dotIdx` in `text` is an abbreviation, initial, or decimal — not a sentence end. */
function isNonTerminalPeriod(text: string, dotIdx: number, nextCharIdx: number): boolean {
  if (text[dotIdx] !== ".") return false;

  // Find the token immediately preceding the dot
  let wordStart = dotIdx;
  while (wordStart > 0 && /[A-Za-z0-9'.-]/.test(text[wordStart - 1])) wordStart--;
  const token = text.slice(wordStart, dotIdx);
  if (!token) return true;

  // Decimal or numbered list item ("3.14", "1. First")
  if (/^\d+$/.test(token)) return true;

  // Single-letter initial ("O.", "J.", "A.") or dotted acronym ("U.S.", "Ph.D.", "a.m.", "e.g.")
  const bare = token.replace(/['’]s$/i, "").toLowerCase();
  if (/^[a-z]$/i.test(bare)) return true;
  if (/^(?:[a-z]\.)+[a-z]?$/i.test(token)) return true;

  // Known abbreviations ("Mr.", "Dr.", "etc.")
  const cleanWord = bare.replace(/\./g, "");
  if (ABBREVIATIONS.has(cleanWord)) return true;

  // Followed by a lowercase letter ("e.g. something") -> continuation of same sentence
  const nextChar = text[nextCharIdx];
  if (nextChar && /[a-z]/.test(nextChar)) return true;

  return false;
}

export type SpokenSpan = {
  text: string;
  cfi: string;
};

type TextSeg = {
  node: Text;
  start: number;
  end: number;
};

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "ASIDE"]);

function isSkippedElement(el: Element | null): boolean {
  let cur = el;
  while (cur) {
    if (SKIP_TAGS.has(cur.tagName.toUpperCase())) return true;
    cur = cur.parentElement;
  }
  return false;
}

/**
 * Split a flat text string into complete, natural sentences while preserving
 * exact `[start, end)` character offsets into the original string.
 * Respects initials (e.g. "O. J."), titles ("Mr.", "Dr."), abbreviations, and keeps full sentences intact.
 */
export function splitWithOffsets(raw: string): Array<{ text: string; start: number; end: number }> {
  const results: Array<{ text: string; start: number; end: number }> = [];

  const pushSlice = (s: number, e: number) => {
    let a = s;
    let b = e;
    while (a < b && /\s/.test(raw[a])) a++;
    while (b > a && /\s/.test(raw[b - 1])) b--;
    if (b <= a) return;
    const text = raw.slice(a, b).replace(/\s+/g, " ").trim();
    if (!text) return;
    if (text.length <= MAX_CHUNK_CHARS) {
      results.push({ text, start: a, end: b });
      return;
    }
    // Subdivide long sentences on clause punctuation (, ; : —)
    const slice = raw.slice(a, b);
    const clauseRe = /[,;:\u2014]\s+/g;
    let chunkStart = 0;
    let lastBreak = -1;
    let m: RegExpExecArray | null;
    while ((m = clauseRe.exec(slice)) !== null) {
      const candidateEnd = m.index + m[0].length;
      if (candidateEnd - chunkStart > MAX_CHUNK_CHARS && lastBreak > chunkStart) {
        pushHardWrapped(a + chunkStart, a + lastBreak);
        chunkStart = lastBreak;
      }
      lastBreak = candidateEnd;
    }
    if (chunkStart < slice.length) {
      pushHardWrapped(a + chunkStart, b);
    }
  };

  const pushHardWrapped = (s: number, e: number) => {
    let cur = s;
    while (cur < e) {
      while (cur < e && /\s/.test(raw[cur])) cur++;
      if (cur >= e) break;
      if (e - cur <= MAX_CHUNK_CHARS) {
        const text = raw.slice(cur, e).replace(/\s+/g, " ").trim();
        if (text) results.push({ text, start: cur, end: e });
        break;
      }
      const windowEnd = cur + MAX_CHUNK_CHARS;
      let cut = raw.lastIndexOf(" ", windowEnd);
      if (cut <= cur + 40) cut = windowEnd;
      const text = raw.slice(cur, cut).replace(/\s+/g, " ").trim();
      if (text) results.push({ text, start: cur, end: cut });
      cur = cut;
    }
  };

  // Walk paragraphs separated by blank lines or block breaks (\n)
  const paraRe = /\n+/g;
  let paraStart = 0;
  let pm: RegExpExecArray | null;
  const processPara = (ps: number, pe: number) => {
    const para = raw.slice(ps, pe);
    const sentRe = /([.!?…]+)["”’)\]]*(\s+|$)/g;
    let sStart = 0;
    let sm: RegExpExecArray | null;
    while ((sm = sentRe.exec(para)) !== null) {
      const punct = sm[1];
      const dotIdx = sm.index + punct.length - 1;
      const nextCharIdx = sm.index + sm[0].length;
      // Skip single-dot abbreviations/initials ("O. J.", "Mr.", "Dr.", "U.S.", "1.")
      if (punct === "." && isNonTerminalPeriod(para, dotIdx, nextCharIdx)) {
        continue;
      }
      // Skip mid-sentence ellipsis followed by a lowercase word ("... and then")
      if ((punct.length > 1 || punct === "…") && para[nextCharIdx] && /[a-z]/.test(para[nextCharIdx])) {
        continue;
      }
      const sEnd = nextCharIdx;
      pushSlice(ps + sStart, ps + sEnd);
      sStart = sEnd;
    }
    if (sStart < para.length) {
      pushSlice(ps + sStart, pe);
    }
  };

  while ((pm = paraRe.exec(raw)) !== null) {
    processPara(paraStart, pm.index);
    paraStart = pm.index + pm[0].length;
  }
  if (paraStart < raw.length) {
    processPara(paraStart, raw.length);
  }

  return results;
}

const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "BLOCKQUOTE",
  "SECTION",
  "ARTICLE",
  "TR",
  "DT",
  "DD",
  "BR",
]);

function nearestBlock(node: Node): Element | null {
  let cur = node.parentElement;
  while (cur && !BLOCK_TAGS.has(cur.tagName.toUpperCase())) {
    cur = cur.parentElement;
  }
  return cur;
}

/**
 * Walk a chapter's DOM from `startRange` (current page or selection) to the end of `doc.body`,
 * returning every spoken sentence paired with its exact EPUB CFI for live highlighting & auto page-turn.
 */
export function extractChapterSpans(
  view: { getCFI?: (index: number, range: Range) => string } | null | undefined,
  doc: Document | undefined,
  sectionIndex: number,
  startRange?: Range | null,
): SpokenSpan[] {
  if (!view?.getCFI || !doc?.body) return [];

  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const segs: TextSeg[] = [];
  const parts: string[] = [];
  let cursor = 0;
  let lastBlock: Element | null = null;

  const hasStart = !!(startRange && startRange.startContainer?.ownerDocument === doc);
  let started = !hasStart;

  let node: Node | null;
  while ((node = walker.nextNode())) {
    const textNode = node as Text;
    if (isSkippedElement(textNode.parentElement)) continue;
    const val = textNode.nodeValue ?? "";
    if (!val) continue;

    let sliceStart = 0;
    if (!started && startRange) {
      if (textNode === startRange.startContainer) {
        started = true;
        sliceStart = Math.max(0, Math.min(val.length, startRange.startOffset));
      } else {
        try {
          const cmp = doc.createRange();
          cmp.setStart(textNode, val.length);
          cmp.collapse(true);
          if (cmp.compareBoundaryPoints(Range.START_TO_START, startRange) >= 0) {
            started = true;
            // If startRange starts inside this node's range
            const cmpStart = doc.createRange();
            cmpStart.setStart(textNode, 0);
            cmpStart.collapse(true);
            if (cmpStart.compareBoundaryPoints(Range.START_TO_START, startRange) < 0 && startRange.startContainer === textNode) {
              sliceStart = startRange.startOffset;
            }
          } else {
            continue;
          }
        } catch {
          continue;
        }
      }
    }

    const sub = sliceStart > 0 ? val.slice(sliceStart) : val;
    if (!sub) continue;

    const blk = nearestBlock(textNode);
    if (lastBlock && blk !== lastBlock) {
      parts.push("\n");
      cursor += 1;
    }
    lastBlock = blk;

    const segStart = cursor;
    parts.push(sub);
    cursor += sub.length;
    segs.push({
      node: textNode,
      start: segStart - sliceStart,
      end: cursor,
    });
  }

  const fullText = parts.join("");
  const chunks = splitWithOffsets(fullText);
  if (!chunks.length) return [];

  const spans: SpokenSpan[] = [];
  let segIdx = 0;

  for (const ch of chunks) {
    // Advance segIdx to the first segment whose end > ch.start
    while (segIdx < segs.length && segs[segIdx].end <= ch.start) segIdx++;
    if (segIdx >= segs.length) break;

    const startSeg = segs[segIdx];
    const startOff = Math.max(0, Math.min(startSeg.node.length, ch.start - startSeg.start));

    let endSegIdx = segIdx;
    while (endSegIdx + 1 < segs.length && segs[endSegIdx].end < ch.end) endSegIdx++;
    const endSeg = segs[endSegIdx];
    const endOff = Math.max(0, Math.min(endSeg.node.length, ch.end - endSeg.start));

    try {
      const r = doc.createRange();
      r.setStart(startSeg.node, startOff);
      r.setEnd(endSeg.node, endOff);
      const cfi = view.getCFI(sectionIndex, r);
      if (cfi) spans.push({ text: ch.text, cfi });
    } catch {
      /* skip malformed boundary */
    }
  }

  return spans;
}
