import type { HighlightStyle, InkStroke, StickyColor } from "./types";

export type HighlightSwatch = {
  id: string;
  label: string;
  hex: string;
};

/** Warm, paper-friendly highlight & ink palette inspired by Apple Books and GoodNotes. */
export const HIGHLIGHT_SWATCHES: readonly HighlightSwatch[] = [
  { id: "lemon", label: "Lemon", hex: "#F5CB2E" },
  { id: "coral", label: "Coral", hex: "#F08A74" },
  { id: "sage", label: "Sage", hex: "#7CB968" },
  { id: "sky", label: "Sky", hex: "#68A6E8" },
  { id: "lavender", label: "Lavender", hex: "#B08AE6" },
];

export const INK_SWATCHES: readonly HighlightSwatch[] = [
  { id: "ink", label: "Ink", hex: "#2E2A1F" },
  { id: "lemon", label: "Lemon", hex: "#F5CB2E" },
  { id: "coral", label: "Coral", hex: "#E86F58" },
  { id: "sage", label: "Sage", hex: "#5F8A3C" },
  { id: "sky", label: "Sky", hex: "#4A8FD9" },
  { id: "lavender", label: "Lavender", hex: "#936AD6" },
];

export const HIGHLIGHT_STYLES: readonly { id: HighlightStyle; label: string }[] = [
  { id: "highlight", label: "Highlight" },
  { id: "underline", label: "Underline" },
  { id: "squiggly", label: "Squiggly" },
  { id: "strikethrough", label: "Strike" },
];

export const QUICK_TAGS = ["Key idea", "Favorite", "Question", "Quote", "Remember"] as const;

export type StickyPalette = {
  id: StickyColor;
  label: string;
  swatch: string;
  bg: string;
  darkBg: string;
  border: string;
  darkBorder: string;
  fold: string;
  darkFold: string;
  accent: string;
};

export const STICKY_PALETTES: Record<StickyColor, StickyPalette> = {
  lemon: {
    id: "lemon",
    label: "Butter",
    swatch: "#F5CB2E",
    bg: "#FFF5BE",
    darkBg: "#3C3418",
    border: "rgba(212, 166, 16, 0.35)",
    darkBorder: "rgba(245, 203, 46, 0.32)",
    fold: "#F1DA78",
    darkFold: "#534821",
    accent: "#C89500",
  },
  coral: {
    id: "coral",
    label: "Blush",
    swatch: "#F08A74",
    bg: "#FFE3DC",
    darkBg: "#3F241F",
    border: "rgba(226, 118, 95, 0.32)",
    darkBorder: "rgba(240, 138, 116, 0.32)",
    fold: "#F7C3B6",
    darkFold: "#58332C",
    accent: "#D9664E",
  },
  sage: {
    id: "sage",
    label: "Mint",
    swatch: "#7CB968",
    bg: "#E2F4DA",
    darkBg: "#21351F",
    border: "rgba(104, 166, 84, 0.32)",
    darkBorder: "rgba(124, 185, 104, 0.32)",
    fold: "#C1E3B3",
    darkFold: "#304C2D",
    accent: "#4E873B",
  },
  sky: {
    id: "sky",
    label: "Sky",
    swatch: "#68A6E8",
    bg: "#DFF0FF",
    darkBg: "#1D2E40",
    border: "rgba(86, 152, 224, 0.32)",
    darkBorder: "rgba(104, 166, 232, 0.32)",
    fold: "#B9DCFA",
    darkFold: "#2A435C",
    accent: "#3A7EC9",
  },
  lavender: {
    id: "lavender",
    label: "Lilac",
    swatch: "#B08AE6",
    bg: "#EFE4FF",
    darkBg: "#2F2340",
    border: "rgba(162, 120, 224, 0.32)",
    darkBorder: "rgba(176, 138, 230, 0.32)",
    fold: "#D7C2F7",
    darkFold: "#44325C",
    accent: "#8458C7",
  },
  paper: {
    id: "paper",
    label: "Paper",
    swatch: "#E7DFCA",
    bg: "#FFFDF5",
    darkBg: "#29251D",
    border: "rgba(46, 42, 31, 0.14)",
    darkBorder: "rgba(238, 230, 211, 0.16)",
    fold: "#EAE2CD",
    darkFold: "#3A352A",
    accent: "#8A8170",
  },
};

export const STICKY_COLORS: StickyColor[] = ["lemon", "coral", "sage", "sky", "lavender", "paper"];

/** Resolve an annotation's display color: explicit swatch/hex wins, else the reader's profile color. */
export function resolveHighlightColor(color: string | null | undefined, readerColor: string): string {
  if (!color) return readerColor;
  if (color.startsWith("#")) return color;
  const swatch = HIGHLIGHT_SWATCHES.find((s) => s.id === color);
  return swatch ? swatch.hex : readerColor;
}

export function resolveHighlightStyle(style: string | null | undefined): HighlightStyle {
  if (style === "underline" || style === "squiggly" || style === "strikethrough") return style;
  return "highlight";
}

export function resolveStickyPalette(color: string | null | undefined): StickyPalette {
  if (color && color in STICKY_PALETTES) return STICKY_PALETTES[color as StickyColor];
  return STICKY_PALETTES.lemon;
}

/** Toggle a Markdown checklist line (`- [ ]` <-> `- [x]`) at a given line index. */
export function toggleChecklistLine(body: string, lineIndex: number): string {
  const lines = body.split("\n");
  if (lineIndex < 0 || lineIndex >= lines.length) return body;
  const line = lines[lineIndex];
  if (/^\s*-\s*\[ \]/.test(line)) {
    lines[lineIndex] = line.replace(/^(\s*-\s*)\[ \]/, "$1[x]");
  } else if (/^\s*-\s*\[[xX]\]/.test(line)) {
    lines[lineIndex] = line.replace(/^(\s*-\s*)\[[xX]\]/, "$1[ ]");
  }
  return lines.join("\n");
}

/** Export highlights, sticky notes, and notebook notes to clean Readwise-style Markdown. */
export function formatNotesAsMarkdown(opts: {
  title: string;
  subtitle?: string | null;
  highlights?: Array<{
    quote: string;
    note?: string | null;
    emoji?: string | null;
    tags?: string[] | null;
    where?: string | null;
    author?: string | null;
    doodle?: InkStroke[] | null;
  }>;
  stickies?: Array<{
    body: string;
    emoji?: string | null;
    where?: string | null;
    author?: string | null;
    doodle?: InkStroke[] | null;
  }>;
}): string {
  const out: string[] = [`# ${opts.title}`];
  if (opts.subtitle) out.push(`_${opts.subtitle}_`);
  out.push("");

  const highlights = opts.highlights ?? [];
  if (highlights.length) {
    out.push("## Highlights & Notes", "");
    for (const h of highlights) {
      const meta = [h.author, h.where, h.emoji].filter(Boolean).join(" · ");
      out.push(`> ${h.quote.replace(/\n+/g, "\n> ")}`);
      if (meta) out.push(`> — ${meta}`);
      out.push("");
      if (h.note) out.push(h.note, "");
      if (h.tags?.length) out.push(`Tags: ${h.tags.map((t) => `#${t.toLowerCase().replace(/\s+/g, "-")}`).join(" ")}`, "");
      if (h.doodle?.length) out.push(`_[Includes doodle sketch (${h.doodle.length} stroke${h.doodle.length === 1 ? "" : "s"})]_`, "");
    }
  }

  const stickies = opts.stickies ?? [];
  if (stickies.length) {
    out.push("## Sticky Notes", "");
    for (const s of stickies) {
      const meta = [s.emoji, s.author, s.where].filter(Boolean).join(" · ");
      if (meta) out.push(`### ${meta}`);
      if (s.body.trim()) out.push(s.body.trim());
      if (s.doodle?.length) out.push(`_[Includes doodle sketch (${s.doodle.length} stroke${s.doodle.length === 1 ? "" : "s"})]_`);
      out.push("");
    }
  }

  return out.join("\n").trim() + "\n";
}
