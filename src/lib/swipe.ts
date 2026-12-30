export type ReadingTab = "books" | "journals";

/** Edge margin reserved for the browser's own back/forward swipe. */
export const SWIPE_EDGE_PX = 24;
export const SWIPE_MAX_MS = 600;
export const SWIPE_MIN_DX = 60;
export const SWIPE_DIRECTION_RATIO = 1.8;

export const PAGE_SWIPE_EDGE_PX = 20;
export const PAGE_SWIPE_MAX_MS = 750;
export const PAGE_SWIPE_MIN_DX = 40;
export const PAGE_SWIPE_FLICK_DX = 24;
export const PAGE_SWIPE_FLICK_MS = 280;
export const PAGE_SWIPE_DIRECTION_RATIO = 1.3;

/** Determine whether a horizontal touch swipe in a reader should turn to the next or previous page. */
export function resolvePageSwipe({
  startX,
  startY,
  endX,
  endY,
  dt,
  viewportWidth,
}: {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  dt: number;
  viewportWidth: number;
}): "next" | "prev" | null {
  if (viewportWidth > 0 && (startX < PAGE_SWIPE_EDGE_PX || startX > viewportWidth - PAGE_SWIPE_EDGE_PX)) {
    return null;
  }
  if (dt <= 0 || dt >= PAGE_SWIPE_MAX_MS) return null;
  const dx = endX - startX;
  const dy = endY - startY;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < absY * PAGE_SWIPE_DIRECTION_RATIO) return null;
  const isDrag = absX >= PAGE_SWIPE_MIN_DX;
  const isFlick = absX >= PAGE_SWIPE_FLICK_DX && dt <= PAGE_SWIPE_FLICK_MS;
  if (!isDrag && !isFlick) return null;
  return dx < 0 ? "next" : "prev";
}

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
