export type ThemeName = "paper" | "sepia" | "matcha" | "night";
export type FontChoice = "book" | "serif" | "sans";
export type LineSpacing = "snug" | "normal" | "airy";
export type PageTransition = "slide" | "fade" | "none";
export type ReadingFlow = "paginated" | "scrolled";
export type LineFocusSize = "off" | "1" | "3" | "5";
export type Prefs = {
  theme: ThemeName;
  size: number;
  font: FontChoice;
  spacing?: LineSpacing;
  paperGrain?: boolean;
  transition?: PageTransition;
  flow?: ReadingFlow;
  lineFocus?: LineFocusSize;
};

export const READING_FLOWS: ReadonlyArray<{ id: ReadingFlow; label: string }> = [
  { id: "paginated", label: "Pages" },
  { id: "scrolled", label: "Scroll" },
];

export const PAGE_TRANSITIONS: ReadonlyArray<{ id: PageTransition; label: string }> = [
  { id: "slide", label: "Slide" },
  { id: "fade", label: "Fade" },
  { id: "none", label: "Instant" },
];

export const LINE_FOCUS_OPTIONS: ReadonlyArray<{ id: LineFocusSize; label: string; lines: number }> = [
  { id: "off", label: "Off", lines: 0 },
  { id: "1", label: "1 line", lines: 1 },
  { id: "3", label: "3 lines", lines: 3 },
  { id: "5", label: "5 lines", lines: 5 },
];

/** Computes the clear reading-window height (in px) for the Line Focus ruler. */
export function lineFocusBandHeight(
  focus: LineFocusSize | undefined,
  fontSizePct: number = 100,
  spacing: LineSpacing = "normal",
): number {
  if (!focus || focus === "off") return 0;
  const lines = focus === "1" ? 1 : focus === "3" ? 3 : 5;
  const basePx = 17 * (Math.min(200, Math.max(60, fontSizePct)) / 100);
  const linePx = basePx * (LINE_HEIGHTS[spacing] ?? 1.6);
  // Add a touch of vertical breathing room so ascenders/descenders never clip
  return Math.round(lines * linePx + 14);
}

/** Clamps the vertical center of the Line Focus band to stay comfortably inside the viewport. */
export function clampFocusCenter(yRatio: number): number {
  if (!Number.isFinite(yRatio)) return 0.42;
  return Math.min(0.86, Math.max(0.14, yRatio));
}

/** Partner notes unlock once you've read up to them (with a little wiggle room for different screen sizes). */
export const SPOILER_SLACK = 0.003;

export const THEMES: Record<ThemeName, { label: string; bg: string; fg: string; muted: string; link: string; chrome: string }> = {
  paper: { label: "Paper", bg: "#FFFDF5", fg: "#2E2A1F", muted: "#9a917e", link: "#8a6a00", chrome: "#FFFDF5" },
  sepia: { label: "Sepia", bg: "#F3E9D2", fg: "#4A3B27", muted: "#9b8a6c", link: "#7b5a14", chrome: "#F3E9D2" },
  matcha: { label: "Matcha", bg: "#EEF3E8", fg: "#2A3324", muted: "#75836B", link: "#4E7531", chrome: "#EEF3E8" },
  night: { label: "Night", bg: "#1C1A16", fg: "#D8CFBC", muted: "#7f776a", link: "#E5C55A", chrome: "#26231c" },
};

const LINE_HEIGHTS: Record<LineSpacing, number> = {
  snug: 1.45,
  normal: 1.6,
  airy: 1.85,
};

export const DEFAULT_PREFS: Prefs = { theme: "paper", size: 100, font: "book" };

/** Resolve initial reader preferences: saved prefs win; otherwise dark mode starts in Night. */
export function resolveInitialPrefs(savedJson: string | null, appIsDark: boolean): Prefs {
  if (savedJson) {
    try {
      const parsed = { ...DEFAULT_PREFS, ...JSON.parse(savedJson) } as Prefs & { transition?: string };
      if (parsed.transition && !["slide", "fade", "none"].includes(parsed.transition)) {
        parsed.transition = "slide";
      }
      if (parsed.flow && !["paginated", "scrolled"].includes(parsed.flow)) {
        parsed.flow = "paginated";
      }
      return parsed as Prefs;
    } catch {
      /* fall through to default */
    }
  }
  return appIsDark ? { ...DEFAULT_PREFS, theme: "night" } : DEFAULT_PREFS;
}

/** Inset selection outline for Text sheet buttons, so the outline isn't clipped by the sheet's edge. */
export function optionOutlineShadow(selected: boolean, unselectedBorder = false): string | undefined {
  if (selected) return "inset 0 0 0 2px #E0AD00";
  return unselectedBorder ? "inset 0 0 0 1px rgba(127,127,127,.25)" : undefined;
}

/** Paint the document behind the reader in the book's theme color (for Android's bottom bar) and return cleanup. */
export function applyReaderChromeBg(bg: string, doc: Document = document): () => void {
  doc.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
  const root = doc.documentElement;
  root.style.backgroundColor = bg;
  doc.body.style.backgroundColor = bg;
  return () => {
    const restore = root.classList.contains("dark") ? "#16140F" : "#FFF8E1";
    doc.querySelector('meta[name="theme-color"]')?.setAttribute("content", restore);
    root.style.backgroundColor = "";
    doc.body.style.backgroundColor = "";
  };
}

/** Filter annotations to own notes + partner notes at or before seenUpTo (+ slack). */
export function visibleAnnotations<T extends { reader_id: string; fraction: number }>(
  anns: readonly T[],
  meId: string | undefined,
  seenUpTo: number,
  slack: number = SPOILER_SLACK,
): T[] {
  return anns.filter((a) => a.reader_id === meId || a.fraction <= seenUpTo + slack);
}

/** Stable identity key for visible highlights so page turns don't trigger redundant redraws. */
export function visibleAnnotationsKey(visible: ReadonlyArray<{ id: string; cfi: string }>): string {
  return visible.map((a) => `${a.id}:${a.cfi}`).join(",");
}

export type PaperOverlayState<Sel = unknown, Note = unknown> = {
  selection: Sel | null;
  composer: boolean;
  openIds: string[] | null;
  notesOpen: boolean;
  cardFor: Note | null;
};

/** Clean slate returned when Next hides the paper reader so a hidden page can't save a highlight. */
export function resetPaperOverlays<Sel = unknown, Note = unknown>(): PaperOverlayState<Sel, Note> {
  return { selection: null, composer: false, openIds: null, notesOpen: false, cardFor: null };
}

/** Preserve selection while writing a note (focus shift clears DOM selection). */
export function nextPaperSelection<Sel>(current: Sel | null, incoming: Sel | null, composerOpen: boolean): Sel | null {
  return composerOpen ? current : incoming;
}

const FAMILIES: Record<Exclude<FontChoice, "book">, string> = {
  serif: `ui-serif, "New York", "Iowan Old Style", Georgia, serif`,
  sans: `ui-sans-serif, -apple-system, system-ui, "Segoe UI", Roboto, sans-serif`,
};

let lastTheme: ThemeName | null = null;
let lastSize = -1;
let lastFont: FontChoice | null = null;
let lastSpacing: LineSpacing = "normal";
let lastCss = "";

/** CSS injected into the book pages. */
export function bookCSS(p: Prefs) {
  const spacing: LineSpacing = p.spacing ?? "normal";
  if (p.theme === lastTheme && p.size === lastSize && p.font === lastFont && spacing === lastSpacing) return lastCss;
  const t = THEMES[p.theme] ?? THEMES.paper;
  const night = p.theme === "night";
  const family = p.font === "book" ? null : FAMILIES[p.font];
  const lineHeight = LINE_HEIGHTS[spacing] ?? 1.6;
  const css = `
@namespace epub "http://www.idpf.org/2007/ops";
html {
  color-scheme: light; /* keeps the page see-through so the app's theme color shows */
  color: ${t.fg} !important;
  background: transparent !important; /* the app paints the page color, so theme switches apply everywhere */
  font-size: ${p.size}% !important;
  -webkit-text-size-adjust: none;
}
body { color: inherit !important; background: transparent !important; }
${night ? `body * { color: inherit !important; background-color: transparent !important; border-color: #3a362e !important; }
img { filter: brightness(.85); }` : ""}
a:link, a:visited { color: ${t.link} !important; }
p, li, blockquote, dd {
  line-height: ${lineHeight};
  -webkit-hyphens: auto;
  hyphens: auto;
  widows: 2;
  orphans: 2;
}
${family ? `body, p, li, blockquote, dd, div, span, em, i, b, strong { font-family: ${family} !important; }` : ""}
img, svg { max-width: 100%; }
pre { white-space: pre-wrap !important; }
::selection { background: rgba(245, 203, 46, .45); }
aside[epub|type~="endnote"], aside[epub|type~="footnote"],
aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
`;
  lastTheme = p.theme;
  lastSize = p.size;
  lastFont = p.font;
  lastSpacing = spacing;
  lastCss = css;
  return css;
}
