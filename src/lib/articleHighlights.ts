export type TextNodeLike<E = unknown, Self = unknown> = {
  length: number;
  data: string;
  splitText(offset: number): Self;
  parentNode: { insertBefore(newNode: E, refNode: Self | null): unknown } | null;
};

export type WrapSpan = { start: number; end: number; noteId: string; color: string; badge?: string };
export type Segment<N = TextNodeLike> = { node: N; start: number; end: number };

/** Binary search: largest index i with starts[i] <= target (or 0 if target <= starts[0]). */
export function findStartNodeIndex(starts: Int32Array, len: number, target: number): number {
  let lo = 0, hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (starts[mid] <= target) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Wrap multiple [start, end) ranges in a single DOM tree pass via O(log T) bucket index. */
export function wrapRangesIndexed<N extends TextNodeLike<E, N>, E extends { appendChild(child: N): unknown }>(
  initialNodes: readonly N[],
  ranges: readonly { start: number; end: number; make: () => E; onWrapped?: (parts: E[]) => void }[],
): void {
  const n0 = initialNodes.length;
  if (n0 === 0 || ranges.length === 0) return;

  const bucketStarts = new Int32Array(n0);
  const bucketEnds = new Int32Array(n0);
  const buckets: (N | Segment<N>[])[] = new Array(n0);
  let count = 0, pos = 0;
  for (let i = 0; i < n0; i++) {
    const node = initialNodes[i];
    const len = node.length;
    if (len === 0) continue;
    bucketStarts[count] = pos;
    pos += len;
    bucketEnds[count] = pos;
    buckets[count++] = node;
  }
  if (count === 0) return;

  const splitAndWrap = (node: N, a: number, b: number, make: () => E, wrapped: E[]): [N, N | null] => {
    let target = node;
    let tail: N | null = null;
    if (b < target.length) tail = target.splitText(b) as N;
    if (a > 0) target = target.splitText(a) as N;
    const el = make();
    target.parentNode?.insertBefore(el, target);
    el.appendChild(target);
    wrapped.push(el);
    return [target, tail];
  };

  for (let r = 0; r < ranges.length; r++) {
    const { start, end, make, onWrapped } = ranges[r];
    if (start >= end || end <= 0 || start >= pos) continue;

    let lo = 0, hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (bucketEnds[mid] <= start) lo = mid + 1;
      else hi = mid;
    }

    const wrapped: E[] = [];
    for (let bi = lo; bi < count; bi++) {
      const bStart = bucketStarts[bi];
      if (bStart >= end) break;
      const bEnd = bucketEnds[bi];
      const entry = buckets[bi];

      if (!Array.isArray(entry)) {
        const a = start > bStart ? start - bStart : 0;
        const b = end < bEnd ? end - bStart : bEnd - bStart;
        const [target, tail] = splitAndWrap(entry, a, b, make, wrapped);
        if (a > 0 || tail) {
          const segs: Segment<N>[] = [];
          if (a > 0) segs.push({ node: entry, start: bStart, end: bStart + a });
          segs.push({ node: target, start: bStart + a, end: bStart + b });
          if (tail) segs.push({ node: tail, start: bStart + b, end: bEnd });
          buckets[bi] = segs;
        }
      } else {
        for (let si = 0; si < entry.length; si++) {
          const seg = entry[si];
          if (seg.start >= end) break;
          if (seg.end <= start) continue;
          const from = seg.start, to = seg.end;
          const a = start > from ? start - from : 0;
          const b = end < to ? end - from : to - from;
          const [target, tail] = splitAndWrap(seg.node, a, b, make, wrapped);
          if (a > 0 && tail) {
            seg.end = from + a;
            entry.splice(si + 1, 0, { node: target, start: from + a, end: from + b }, { node: tail, start: from + b, end: to });
            si += 2;
          } else if (a > 0) {
            seg.end = from + a;
            entry.splice(si + 1, 0, { node: target, start: from + a, end: to });
            si += 1;
          } else if (tail) {
            seg.end = from + b;
            entry.splice(si + 1, 0, { node: tail, start: from + b, end: to });
            si += 1;
          }
        }
      }
    }
    onWrapped?.(wrapped);
  }
}

/**
 * Compute start offset, end offset, quote text, and total text length in a SINGLE
 * TreeWalker pass (replacing 3 full DOM walks + Range.intersectsNode per node).
 */
export function selectionOffsetsFromTextNodes(
  nodes: readonly { data: string; length: number }[],
  startContainer: unknown,
  startOffset: number,
  endContainer: unknown,
  endOffset: number,
  isDescendant: (ancestor: unknown, node: unknown) => boolean,
): { start: number; end: number; totalLength: number; quote: string } {
  let pos = 0;
  let start = -1;
  let end = -1;
  const startIsText = typeof (startContainer as { nodeType?: number })?.nodeType === "number"
    ? (startContainer as { nodeType: number }).nodeType === 3
    : false;
  const endIsText = typeof (endContainer as { nodeType?: number })?.nodeType === "number"
    ? (endContainer as { nodeType: number }).nodeType === 3
    : false;

  const quoteParts: string[] = [];

  for (let i = 0; i < nodes.length; i++) {
    const t = nodes[i];
    const len = t.length;

    if (start === -1) {
      if (t === startContainer) {
        start = pos + startOffset;
      } else if (!startIsText && isDescendant(startContainer, t)) {
        start = pos;
      }
    }

    if (end === -1) {
      if (t === endContainer) {
        end = pos + endOffset;
      } else if (!endIsText && isDescendant(endContainer, t)) {
        // Will be refined if needed; for element containers, handled by fallback
      }
    }

    if (start !== -1 && (end === -1 || pos < end)) {
      const sliceStart = start > pos ? start - pos : 0;
      const sliceEnd = end !== -1 && end < pos + len ? end - pos : len;
      if (sliceEnd > sliceStart) {
        quoteParts.push(sliceStart === 0 && sliceEnd === len ? t.data : t.data.slice(sliceStart, sliceEnd));
      }
    }

    pos += len;
  }

  return {
    start: start === -1 ? 0 : start,
    end: end === -1 ? pos : end,
    totalLength: pos,
    quote: quoteParts.join("").replace(/\s+/g, " ").trim(),
  };
}
