export type ReadingTab = "books" | "journals";

/** Edge margin reserved for the browser's own back/forward swipe. */
export const SWIPE_EDGE_PX = 24;
export const SWIPE_MAX_MS = 600;
export const SWIPE_MIN_DX = 60;
export const SWIPE_DIRECTION_RATIO = 1.8;

/** Determine whether a touch gesture on Reading should switch tabs, and to which tab. */
export function resolveSwipeTab({
  startX,
  startY,
  endX,
  endY,
  dt,
  viewportWidth,
  currentTab,
}: {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  dt: number;
  viewportWidth: number;
  currentTab: ReadingTab;
}): ReadingTab | null {
  if (startX < SWIPE_EDGE_PX || startX > viewportWidth - SWIPE_EDGE_PX) return null;
  const dx = endX - startX;
  const dy = endY - startY;
  if (dt >= SWIPE_MAX_MS || Math.abs(dx) < SWIPE_MIN_DX || Math.abs(dx) < Math.abs(dy) * SWIPE_DIRECTION_RATIO) {
    return null;
  }
  const next: ReadingTab = dx < 0 ? "journals" : "books";
  return next === currentTab ? null : next;
}
