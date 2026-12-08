import type { InkPoint, InkStroke } from "./types";

const round4 = (n: number) => Math.round(n * 10000) / 10000;

export function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

export function roundPoint(x: number, y: number): InkPoint {
  return [round4(clamp01(x)), round4(clamp01(y))];
}

/** Squared distance from point p to line segment a-b. */
export function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

/**
 * Ramer-Douglas-Peucker simplification for normalized [0..1] ink strokes.
 * Keeps strokes visually smooth while cutting storage size by ~70%.
 */
export function simplifyPoints(points: readonly InkPoint[], epsilon = 0.0018): InkPoint[] {
  if (points.length <= 2) return points.map(([x, y]) => [round4(x), round4(y)]);
  const epsSq = epsilon * epsilon;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    const [ax, ay] = points[start];
    const [bx, by] = points[end];
    let maxDistSq = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const [px, py] = points[i];
      const d = pointToSegmentDistSq(px, py, ax, ay, bx, by);
      if (d > maxDistSq) {
        maxDistSq = d;
        maxIdx = i;
      }
    }
    if (maxDistSq > epsSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: InkPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push([round4(points[i][0]), round4(points[i][1])]);
  }
  return out;
}

/**
 * Convert normalized [0..1] points to a silky smooth SVG path string using quadratic Bézier midpoints.
 * Single-point taps produce a zero-length line so `stroke-linecap="round"` draws a crisp dot.
 */
export function strokeToSvgPath(points: readonly InkPoint[], width: number, height: number): string {
  const n = points.length;
  if (n === 0) return "";
  const fx = (v: number) => +(v * width).toFixed(2);
  const fy = (v: number) => +(v * height).toFixed(2);
  if (n === 1) {
    const x = fx(points[0][0]);
    const y = fy(points[0][1]);
    return `M${x} ${y}L${x} ${y}`;
  }
  if (n === 2) {
    return `M${fx(points[0][0])} ${fy(points[0][1])}L${fx(points[1][0])} ${fy(points[1][1])}`;
  }

  let d = `M${fx(points[0][0])} ${fy(points[0][1])}`;
  for (let i = 1; i < n - 1; i++) {
    const x1 = fx(points[i][0]);
    const y1 = fy(points[i][1]);
    const mx = +(((points[i][0] + points[i + 1][0]) * width) / 2).toFixed(2);
    const my = +(((points[i][1] + points[i + 1][1]) * height) / 2).toFixed(2);
    d += `Q${x1} ${y1} ${mx} ${my}`;
  }
  const last = points[n - 1];
  d += `L${fx(last[0])} ${fy(last[1])}`;
  return d;
}

/** Hit-test a normalized point against a stroke (for GoodNotes-style object eraser). */
export function hitTestStroke(
  stroke: InkStroke,
  x: number,
  y: number,
  radius = 0.025,
  aspect = 1,
): boolean {
  const pts = stroke.points;
  if (!pts.length) return false;
  // Scale eraser tolerance slightly for thicker highlighter strokes
  const effective = radius + (stroke.tool === "highlighter" ? 0.012 : 0);
  const rSq = effective * effective;
  const py = y * aspect;
  if (pts.length === 1) {
    const dx = x - pts[0][0];
    const dy = py - pts[0][1] * aspect;
    return dx * dx + dy * dy <= rSq;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const d = pointToSegmentDistSq(
      x,
      py,
      pts[i][0],
      pts[i][1] * aspect,
      pts[i + 1][0],
      pts[i + 1][1] * aspect,
    );
    if (d <= rSq) return true;
  }
  return false;
}

/** Compute stroke width in viewBox units (where viewBox width is 1000). */
export function strokeViewWidth(stroke: Pick<InkStroke, "tool" | "size">): number {
  const base = Math.max(1, Math.min(48, stroke.size));
  return stroke.tool === "highlighter" ? base * 3.4 : base;
}

/** Build a wavy SVG squiggly path inside a normalized rectangle (viewBox 0..1000). */
export function squigglyPath(x: number, y: number, w: number, h: number): string {
  const left = x * 1000;
  const width = w * 1000;
  const bottom = (y + h) * 1000;
  const step = 6;
  const amp = 2.2;
  const count = Math.max(2, Math.round(width / step));
  const dx = width / count;
  let d = `M${left.toFixed(1)} ${bottom.toFixed(1)}`;
  for (let i = 0; i < count; i++) {
    const cx = left + (i + 0.5) * dx;
    const cy = bottom + (i % 2 === 0 ? -amp : amp);
    const ex = left + (i + 1) * dx;
    d += `Q${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${bottom.toFixed(1)}`;
  }
  return d;
}
