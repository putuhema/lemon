/**
 * O(n) grouping and indexing helpers replacing repeated O(n^2) array spreads and linear scans.
 */

/** Group items into a Map in O(n) without spreading arrays on every push. */
export function groupBy<T, K>(items: readonly T[], keyOf: (item: T) => K | null | undefined): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const k = keyOf(item);
    if (k === null || k === undefined) continue;
    const bucket = map.get(k);
    if (bucket) bucket.push(item);
    else map.set(k, [item]);
  }
  return map;
}

/** Count items per key in O(n) for O(1) count lookups in render loops. */
export function countBy<T, K>(items: readonly T[], keyOf: (item: T) => K | null | undefined): Map<K, number> {
  const map = new Map<K, number>();
  for (let i = 0; i < items.length; i++) {
    const k = keyOf(items[i]);
    if (k === null || k === undefined) continue;
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return map;
}

/** Index a list of items by a string key in O(n) for O(1) lookups. */
export function indexBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T> {
  const map = new Map<string, T>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    map.set(keyOf(item), item);
  }
  return map;
}

/**
 * Index progress rows into separate per-reader Maps (me / partner) in O(n)
 * so shelf lookups require zero composite-key string allocations.
 */
export function indexReaderProgress<T extends { reader_id: string }>(
  items: readonly T[],
  itemIdOf: (item: T) => string,
  meId: string,
  partnerId?: string,
): { mine: Map<string, T>; theirs: Map<string, T> } {
  const mine = new Map<string, T>();
  const theirs = new Map<string, T>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.reader_id === meId) mine.set(itemIdOf(item), item);
    else if (partnerId && item.reader_id === partnerId) theirs.set(itemIdOf(item), item);
  }
  return { mine, theirs };
}
