export type Reader = { id: string; name: string; color: string };

export type Book = {
  id: string;
  title: string;
  author: string | null;
  file_path: string;
  cover_path: string | null;
  uploaded_by: string;
  created_at: string;
  series?: string | null;
  series_order?: number | null;
};

export type Progress = {
  reader_id: string;
  book_id: string;
  cfi: string | null;
  fraction: number;
  max_fraction: number;
  chapter: string | null;
  finished_at: string | null;
  updated_at: string;
};

export type HighlightStyle = "highlight" | "underline" | "squiggly" | "strikethrough";

export type StickyColor = "lemon" | "coral" | "sage" | "sky" | "lavender" | "paper";

/** Normalized [x, y] coordinate in [0..1] relative to the drawing surface. */
export type InkPoint = [number, number];

/** A freehand pen or doodle-highlighter stroke stored in normalized coordinates. */
export type InkStroke = {
  id: string;
  tool: "pen" | "highlighter";
  color: string;
  /** Stroke thickness on a 1000-unit canvas width (e.g. 2.5, 4.5, 7.5). */
  size: number;
  points: InkPoint[];
};

export type Annotation = {
  id: string;
  book_id: string;
  reader_id: string;
  cfi: string;
  fraction: number;
  quote: string;
  note: string | null;
  emoji: string | null;
  chapter: string | null;
  color?: string | null;
  style?: HighlightStyle | null;
  tags?: string[] | null;
  doodle?: InkStroke[] | null;
  created_at: string;
};

export type Reply = {
  id: string;
  annotation_id: string;
  reader_id: string;
  body: string;
  created_at: string;
};

/** What the other person is doing right now, shared over the live channel. */
export type Activity = {
  bookId: string | null;
  following: boolean;
};

export type LivePosition = {
  bookId: string;
  cfi: string;
  fraction: number;
  chapter: string | null;
};

/** A live emoji reaction tossed to your partner while reading the same book. */
export type LiveReaction = {
  id: string;
  bookId: string;
  emoji: string;
  fromId: string;
  at: number;
};

export type Bookmark = {
  id: string;
  book_id: string;
  reader_id: string;
  cfi: string;
  fraction: number;
  chapter: string | null;
  excerpt: string | null;
  created_at: string;
};

/** A journal paper (PDF) or a saved web article. */
export type Paper = {
  id: string;
  kind: "pdf" | "article";
  title: string;
  source: string | null;
  byline: string | null;
  source_url: string | null;
  file_path: string | null;
  page_count: number | null;
  added_by: string;
  created_at: string;
};

/** The article's saved HTML, loaded only when you open it. */
export type PaperBody = Paper & { article_html: string | null };

export type PaperProgress = {
  reader_id: string;
  paper_id: string;
  page: number;
  fraction: number;
  max_fraction: number;
  finished_at: string | null;
  updated_at: string;
};

/** A spot on a PDF page, as fractions of the page size. */
export type Rect = { x: number; y: number; w: number; h: number };

/** A highlight on a paper: a page and rectangles on a PDF, or character offsets in an article. */
export type PaperNote = {
  id: string;
  paper_id: string;
  reader_id: string;
  fraction: number;
  quote: string;
  note: string | null;
  emoji: string | null;
  page: number | null;
  rects: Rect[] | null;
  start_offset: number | null;
  end_offset: number | null;
  color?: string | null;
  style?: HighlightStyle | null;
  tags?: string[] | null;
  doodle?: InkStroke[] | null;
  created_at: string;
};

/** A tactile sticky note pinned onto a book page, a PDF/article page, or kept standalone. */
export type StickyNote = {
  id: string;
  reader_id: string;
  book_id: string | null;
  paper_id: string | null;
  cfi: string | null;
  page: number | null;
  fraction: number;
  x: number;
  y: number;
  body: string;
  color: StickyColor;
  emoji: string | null;
  doodle: InkStroke[] | null;
  pinned: boolean;
  created_at: string;
  updated_at: string;
};

/** Freehand pen & doodle-highlighter strokes anchored to a book page/section, PDF page, or article. */
export type PageDoodle = {
  id: string;
  reader_id: string;
  book_id: string | null;
  paper_id: string | null;
  cfi: string | null;
  page: number | null;
  fraction: number;
  strokes: InkStroke[];
  updated_at: string;
};

/** A standalone or book/paper-linked rich notebook entry. */
export type NotebookNote = {
  id: string;
  reader_id: string;
  book_id: string | null;
  paper_id: string | null;
  title: string;
  body: string;
  color: StickyColor;
  tags: string[];
  doodle: InkStroke[] | null;
  pinned: boolean;
  created_at: string;
  updated_at: string;
};

export type VocabStatus = "learning" | "familiar" | "mastered";

/** A word stashed from the dictionary helper while reading, to review and learn later. */
export type VocabWord = {
  id: string;
  reader_id: string;
  word: string;
  phonetic: string | null;
  part_of_speech: string | null;
  definition: string;
  example: string | null;
  context: string | null;
  audio_url: string | null;
  book_id: string | null;
  paper_id: string | null;
  cfi: string | null;
  page: number | null;
  status: VocabStatus;
  note: string | null;
  created_at: string;
  updated_at: string;
};
