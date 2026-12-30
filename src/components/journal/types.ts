import type { InkStroke, PageDoodle, PaperNote, Rect, StickyNote } from "@/lib/types";
import type { StudioTool } from "@/components/DoodleCanvas";

/** Selected text in a paper, with where it is: rectangles on a PDF page, or offsets in an article. */
export type PaperSelection = {
  quote: string;
  /** How far into the paper it is (0–1), used to hide your partner's notes until you get there. */
  fraction: number;
  page?: number;
  rects?: Rect[];
  range?: { start: number; end: number };
};

/** Where you are: the page (PDFs) and how far through (0–1). */
export type Place = { page: number; fraction: number };

export type PaperViewerHandle = {
  scrollToNote: (note: PaperNote) => void;
  scrollToPlace: (place: Place) => void;
  clearSelection: () => void;
};

export type PaperViewerProps = {
  meId: string;
  notes: PaperNote[];
  stickies: StickyNote[];
  doodles: PageDoodle[];
  studioActive: boolean;
  studioTool: StudioTool;
  inkColor: string;
  inkSize: number;
  dictMode: boolean;
  colorOf: (readerId: string) => string;
  initial: Place;
  /** Your partner's place, shown as a marker. */
  partner: (Place & { name: string; color: string }) | null;
  onProgress: (place: Place) => void;
  onSelect: (selection: PaperSelection | null) => void;
  onNoteTap: (ids: string[]) => void;
  onWordTap: (hit: { word: string; context: string; page?: number }) => void;
  onStrokesChange: (page: number, fraction: number, strokes: InkStroke[]) => void;
  onPlaceSticky: (page: number, x: number, y: number, fraction: number) => void;
  onOpenSticky: (sticky: StickyNote) => void;
  onMoveSticky: (id: string, x: number, y: number) => void;
};
