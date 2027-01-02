import type { Book, Progress } from "./types";

/** Minimum reading progress required for an unfinished book to appear on the tower (30%). */
export const MIN_TOWER_FRACTION = 0.3;

export type TowerBookStatus = "read" | "reading";
export type TowerFilter = "all" | "read" | "reading";

export type TowerBookPalette = {
  /** Base cloth color for top/bottom cover boards. */
  cover: string;
  /** Primary front/back spine color. */
  spine: string;
  /** Darker shaded edge of the spine for 3D curvature. */
  spineDark: string;
  /** Foil / band accent color. */
  accent: string;
  /** High-contrast ink color for text on the spine/cover. */
  ink: string;
  /** Warm paper color for fore-edge pages. */
  page: string;
};

export type TowerBookGeometry = {
  /** Book spine length (width across X in px). */
  width: number;
  /** Book front-to-back depth (across Z in px). */
  depth: number;
  /** Book spine thickness (height along Y in px). */
  thickness: number;
  /** Horizontal center offset in px (organic resting shift). */
  offsetX: number;
  /** Depth center offset in px (organic resting shift). */
  offsetZ: number;
  /** Slight yaw twist around Y axis in degrees. */
  yaw: number;
  /** Distance from the bottom of the tower to the bottom of this book in px. */
  bottomY: number;
};

export type TowerBookItem = {
  book: Book;
  progress: Progress;
  status: TowerBookStatus;
  palette: TowerBookPalette;
  geometry: TowerBookGeometry;
  /** 0-indexed position from bottom (0) to top (n - 1). */
  stackIndex: number;
};

export type TowerBuildResult = {
  /** Total books across both read and currently reading (unfiltered). */
  totalCount: number;
  /** Total finished books. */
  readCount: number;
  /** Total currently reading books. */
  readingCount: number;
  /** All items matching the active filter, ordered bottom -> top. */
  allFiltered: TowerBookItem[];
  /** Visible items rendered in the 3D stack (up to maxVisible), ordered bottom -> top. */
  visibleItems: TowerBookItem[];
  /** Number of filtered books omitted from the 3D stack when capped. */
  hiddenCount: number;
  /** Total pixel height of the visible 3D stack. */
  towerHeightPx: number;
  /** Approximate real-world stack height in cm (for all filtered books). */
  estimatedHeightCm: number;
  /** Warm, human-scale comparison for the stack height. */
  heightComparison: string;
};

/**
 * Curated clothbound & linen bookbinding palette harmonious with Lemon's
 * cream/paper/lemon/leaf tones in both light and dark modes.
 */
export const BOOK_PALETTES: readonly TowerBookPalette[] = [
  {
    cover: "#3D6240",
    spine: "#4C754F",
    spineDark: "#2E4C31",
    accent: "#F5CB2E",
    ink: "#FFF8E6",
    page: "#F5EBD4",
  },
  {
    cover: "#B85C3C",
    spine: "#CA6B49",
    spineDark: "#96462B",
    accent: "#F8DFB8",
    ink: "#FFF8F0",
    page: "#F4E9D2",
  },
  {
    cover: "#2F4858",
    spine: "#3B596C",
    spineDark: "#223642",
    accent: "#F5CB2E",
    ink: "#F6F2E7",
    page: "#F2E9D5",
  },
  {
    cover: "#D6A328",
    spine: "#E3B234",
    spineDark: "#B38518",
    accent: "#2E2A1F",
    ink: "#2E2A1F",
    page: "#F7EFE0",
  },
  {
    cover: "#6B4557",
    spine: "#7D5367",
    spineDark: "#513342",
    accent: "#F2D194",
    ink: "#FDF5F2",
    page: "#F3E8D4",
  },
  {
    cover: "#5C4738",
    spine: "#6E5746",
    spineDark: "#453428",
    accent: "#E7C46B",
    ink: "#FAF3E6",
    page: "#EFE3CA",
  },
  {
    cover: "#4E6E78",
    spine: "#5E808B",
    spineDark: "#3B565F",
    accent: "#F7DFA0",
    ink: "#F8F6F0",
    page: "#F4ECD9",
  },
  {
    cover: "#8E4B4B",
    spine: "#A35A5A",
    spineDark: "#703838",
    accent: "#F4D58D",
    ink: "#FFF6F2",
    page: "#F4E8D1",
  },
  {
    cover: "#687A45",
    spine: "#7A8E54",
    spineDark: "#506034",
    accent: "#FFF3C4",
    ink: "#FCFAF2",
    page: "#F5ECD8",
  },
  {
    cover: "#46425E",
    spine: "#575273",
    spineDark: "#343048",
    accent: "#F5CB2E",
    ink: "#F6F3FC",
    page: "#F2EAD7",
  },
];

/** Deterministic 32-bit FNV-1a hash so every book keeps stable dimensions and color. */
export function hashBookSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Map a hashed integer into [min, max] using a bit-mixed lane. */
function pickRange(hash: number, salt: number, min: number, max: number): number {
  const mixed = Math.imul(hash ^ (salt * 2654435761), 2246822519) >>> 0;
  const t = mixed / 4294967295;
  return min + t * (max - min);
}

/** Pick a deterministic clothbound palette for a book. */
export function paletteForBook(book: Pick<Book, "id" | "title">): TowerBookPalette {
  const h = hashBookSeed(`${book.id}:${book.title}`);
  return BOOK_PALETTES[h % BOOK_PALETTES.length];
}

/** Compute deterministic physical proportions for one book in the tower. */
export function computeBookDimensions(
  book: Pick<Book, "id" | "title">,
  stackIndex: number,
  tidy = false,
): Omit<TowerBookGeometry, "bottomY"> {
  const h = hashBookSeed(`${book.id}:${book.title}`);
  // Hero-scale hardcover proportions that stay comfortable on mobile viewports (375px+)
  const width = Math.round(pickRange(h, 1, 168, 206));
  const depth = Math.round(pickRange(h, 2, 114, 140));
  // Subtle title-length influence + hash for cozy spine thickness variation
  const titleBonus = Math.min(5, Math.floor(book.title.length / 16));
  const thickness = Math.round(pickRange(h, 3, 27, 35) + titleBonus);

  // Alternate lean sign mildly so the stack stays visually balanced around center
  const sign = stackIndex % 2 === 0 ? 1 : -1;
  const rawOffsetX = pickRange(h, 4, -10, 10) * 0.7 + sign * pickRange(h, 5, 1, 4.5);
  const rawOffsetZ = pickRange(h, 6, -7, 7);
  const rawYaw = pickRange(h, 7, -7, 7);

  const scale = tidy ? 0.14 : 1;
  return {
    width,
    depth,
    thickness,
    offsetX: Math.round(rawOffsetX * scale * 10) / 10,
    offsetZ: Math.round(rawOffsetZ * scale * 10) / 10,
    yaw: Math.round(rawYaw * scale * 10) / 10,
  };
}

/** Warm human-scale comparison for a book tower's approximate physical height. */
export function describeTowerHeight(count: number, cm: number): string {
  if (count <= 0) return "Ready for your first book";
  if (count === 1) return "Your first volume on the table";
  if (cm < 9) return "About as tall as a lemon";
  if (cm < 15) return "About as tall as a coffee mug";
  if (cm < 24) return "Tall as a stack of pancakes";
  if (cm < 36) return "About as tall as a bedside lamp";
  if (cm < 52) return "Knee-high tower of stories";
  if (cm < 78) return "Reaching the desk edge";
  if (cm < 115) return "As tall as a reading chair";
  return "A proper library spire";
}

function isoTime(iso: string | null | undefined): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Deduplicate and classify a reader's books into Read (finished) and Currently Reading.
 * - Finished books always appear and are sorted oldest -> newest so earlier wins form the tower base.
 * - Currently reading books appear once the reader has reached at least `MIN_TOWER_FRACTION` (30%),
 *   sorted least-recent -> most-recent so your active book sits right on top.
 */
export function classifyTowerBooks(
  books: readonly Book[],
  progressRows: readonly Progress[],
  readerId: string,
): {
  read: Array<{ book: Book; progress: Progress; status: "read" }>;
  reading: Array<{ book: Book; progress: Progress; status: "reading" }>;
} {
  const bookById = new Map<string, Book>();
  for (let i = 0; i < books.length; i++) {
    bookById.set(books[i].id, books[i]);
  }

  // Deduplicate progress rows per book for this reader, preferring finished or newest update
  const bestProg = new Map<string, Progress>();
  for (let i = 0; i < progressRows.length; i++) {
    const p = progressRows[i];
    if (p.reader_id !== readerId) continue;
    if (!bookById.has(p.book_id)) continue;
    const prev = bestProg.get(p.book_id);
    if (!prev) {
      bestProg.set(p.book_id, p);
      continue;
    }
    const prevDone = !!prev.finished_at;
    const curDone = !!p.finished_at;
    if (curDone && !prevDone) {
      bestProg.set(p.book_id, p);
    } else if (curDone === prevDone && isoTime(p.updated_at) >= isoTime(prev.updated_at)) {
      bestProg.set(p.book_id, p);
    }
  }

  const read: Array<{ book: Book; progress: Progress; status: "read" }> = [];
  const reading: Array<{ book: Book; progress: Progress; status: "reading" }> = [];

  for (const [bookId, progress] of bestProg.entries()) {
    const book = bookById.get(bookId);
    if (!book) continue;
    if (progress.finished_at) {
      read.push({ book, progress, status: "read" });
    } else {
      const frac = typeof progress.fraction === "number" && Number.isFinite(progress.fraction) ? progress.fraction : 0;
      if (frac >= MIN_TOWER_FRACTION) {
        reading.push({ book, progress, status: "reading" });
      }
    }
  }

  read.sort((a, b) => {
    const diff = isoTime(a.progress.finished_at) - isoTime(b.progress.finished_at);
    return diff !== 0 ? diff : a.book.id.localeCompare(b.book.id);
  });

  reading.sort((a, b) => {
    const diff = isoTime(a.progress.updated_at) - isoTime(b.progress.updated_at);
    return diff !== 0 ? diff : a.book.id.localeCompare(b.book.id);
  });

  return { read, reading };
}

/**
 * Build the complete 3D stack layout (bottom -> top) with vertical stacking coordinates,
 * palettes, counts, and human-scale height comparison.
 */
export function buildBookTower(
  books: readonly Book[],
  progressRows: readonly Progress[],
  readerId: string,
  filter: TowerFilter = "all",
  options?: { tidy?: boolean; maxVisible?: number },
): TowerBuildResult {
  const tidy = options?.tidy ?? false;
  const maxVisible = Math.max(1, options?.maxVisible ?? 12);

  const { read, reading } = classifyTowerBooks(books, progressRows, readerId);
  const totalCount = read.length + reading.length;
  const readCount = read.length;
  const readingCount = reading.length;

  const combined =
    filter === "read"
      ? read
      : filter === "reading"
        ? reading
        : [...read, ...reading];

  // Assign deterministic geometry & vertical y across all filtered items
  let totalCm = 0;
  let allBottomY = 0;
  const allFiltered: TowerBookItem[] = combined.map((entry, idx) => {
    const dims = computeBookDimensions(entry.book, idx, tidy);
    const item: TowerBookItem = {
      book: entry.book,
      progress: entry.progress,
      status: entry.status,
      palette: paletteForBook(entry.book),
      geometry: { ...dims, bottomY: allBottomY },
      stackIndex: idx,
    };
    allBottomY += dims.thickness;
    // Roughly 2.2cm–3.4cm per volume scaled by spine thickness
    totalCm += dims.thickness * 0.1;
    return item;
  });

  // Cap visible 3D stack to top `maxVisible` volumes so the card stays balanced,
  // recomputing bottomY starting at 0 for the visible slice and ensuring adjacent
  // books never share the exact same cloth palette.
  const sliceStart = Math.max(0, allFiltered.length - maxVisible);
  const hiddenCount = sliceStart;
  let visBottomY = 0;
  let prevPaletteIdx = -1;
  const visibleItems: TowerBookItem[] = allFiltered.slice(sliceStart).map((item, idx) => {
    const dims = computeBookDimensions(item.book, idx, tidy);
    const baseIdx = hashBookSeed(`${item.book.id}:${item.book.title}`) % BOOK_PALETTES.length;
    const paletteIdx = baseIdx === prevPaletteIdx ? (baseIdx + 1) % BOOK_PALETTES.length : baseIdx;
    prevPaletteIdx = paletteIdx;
    const next: TowerBookItem = {
      ...item,
      palette: BOOK_PALETTES[paletteIdx],
      stackIndex: idx,
      geometry: { ...dims, bottomY: visBottomY },
    };
    visBottomY += dims.thickness;
    return next;
  });

  const estimatedHeightCm = Math.round(totalCm);
  return {
    totalCount,
    readCount,
    readingCount,
    allFiltered,
    visibleItems,
    hiddenCount,
    towerHeightPx: visBottomY,
    estimatedHeightCm,
    heightComparison: describeTowerHeight(allFiltered.length, estimatedHeightCm),
  };
}
