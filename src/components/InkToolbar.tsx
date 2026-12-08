"use client";

import { CheckIcon, EraserIcon, HighlighterIcon, PenToolIcon, Redo2Icon, StickyNoteIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import { haptic } from "@/lib/haptics";
import { readerGlass, readerGlassDark } from "@/lib/glass";
import { HIGHLIGHT_SWATCHES, INK_SWATCHES, STICKY_COLORS, STICKY_PALETTES } from "@/lib/notetaking";
import type { StickyColor } from "@/lib/types";
import type { StudioTool } from "./DoodleCanvas";

/**
 * Floating PencilKit / GoodNotes-inspired studio dock for reader markup:
 * Pen, Freehand Doodle Highlighter, Sticky Note placement, Eraser, Undo/Redo, and Clear.
 */
export function InkToolbar({
  tool,
  onToolChange,
  color,
  onColorChange,
  stickyColor,
  onStickyColorChange,
  size,
  onSizeChange,
  canUndo,
  canRedo,
  hasStrokes,
  onUndo,
  onRedo,
  onClear,
  onDone,
  dark = false,
  hint,
}: {
  tool: StudioTool;
  onToolChange: (t: StudioTool) => void;
  color: string;
  onColorChange: (hex: string) => void;
  stickyColor: StickyColor;
  onStickyColorChange: (c: StickyColor) => void;
  size: number;
  onSizeChange: (s: number) => void;
  canUndo: boolean;
  canRedo: boolean;
  hasStrokes: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onDone: () => void;
  dark?: boolean;
  hint?: string;
}) {
  const g = dark ? readerGlassDark : readerGlass;
  const fg = dark ? "#eee6d3" : "#2e2a1f";
  const swatches = tool === "highlighter" ? HIGHLIGHT_SWATCHES : INK_SWATCHES;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center gap-1.5 px-3 pb-[calc(env(safe-area-inset-bottom)+12px)]"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {hint && (
        <span
          className={`fade-in rounded-full px-3 py-1 text-[11px] font-medium ${g}`}
          style={{ color: fg }}
        >
          {hint}
        </span>
      )}
      <div
        className={`sheet-in pointer-events-auto w-full max-w-md rounded-[28px] px-3 py-2.5 ${g}`}
        style={{ color: fg }}
      >
        {/* Top row: Swatches & stroke thickness (or sticky colors) */}
        <div className="mb-2 flex items-center justify-between gap-2 px-1">
          {tool === "sticky" ? (
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium opacity-60">Sticky</span>
              {STICKY_COLORS.map((c) => {
                const pal = STICKY_PALETTES[c];
                return (
                  <button
                    key={c}
                    type="button"
                    aria-label={pal.label}
                    onClick={() => {
                      haptic("tick");
                      onStickyColorChange(c);
                    }}
                    className="size-6 rounded-lg transition-transform duration-150 active:scale-90"
                    style={{
                      background: dark ? pal.darkBg : pal.bg,
                      border: `1.5px solid ${stickyColor === c ? "#E0AD00" : pal.swatch}`,
                      boxShadow: stickyColor === c ? "0 0 0 2px rgba(224,173,0,0.3)" : undefined,
                    }}
                  />
                );
              })}
            </div>
          ) : tool === "eraser" ? (
            <p className="text-xs opacity-70">Swipe over any stroke to erase it</p>
          ) : (
            <>
              <div className="flex items-center gap-2">
                {swatches.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-label={s.label}
                    onClick={() => {
                      haptic("tick");
                      onColorChange(s.hex);
                    }}
                    className="size-6 rounded-full transition-transform duration-150 active:scale-90"
                    style={{
                      background: dark && s.id === "ink" ? "#EEE6D3" : s.hex,
                      boxShadow:
                        color === s.hex
                          ? `0 0 0 2px ${dark ? "#2a261e" : "#fffdf5"}, 0 0 0 4px #E0AD00`
                          : "inset 0 0 0 1px rgba(127,127,127,0.3)",
                    }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1 rounded-full px-1.5 py-0.5" style={{ background: "rgba(127,127,127,0.12)" }}>
                {[
                  { v: 2.5, dot: 5, label: "Fine" },
                  { v: 4.5, dot: 8, label: "Medium" },
                  { v: 8, dot: 11, label: "Bold" },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    aria-label={opt.label}
                    onClick={() => {
                      haptic("tick");
                      onSizeChange(opt.v);
                    }}
                    className={`grid size-7 place-items-center rounded-full transition-[background-color,transform] duration-150 active:scale-90 ${
                      size === opt.v ? "bg-lemon text-on-lemon" : "opacity-65 hover:opacity-100"
                    }`}
                  >
                    <span className="rounded-full bg-current" style={{ width: opt.dot, height: opt.dot }} />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Bottom row: Tool buttons + Undo/Redo/Clear + Done */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1">
            {(
              [
                ["pen", PenToolIcon, "Pen"],
                ["highlighter", HighlighterIcon, "Doodle highlight"],
                ["sticky", StickyNoteIcon, "Sticky note"],
                ["eraser", EraserIcon, "Eraser"],
              ] as const
            ).map(([id, Icon, label]) => (
              <button
                key={id}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={tool === id}
                onClick={() => {
                  haptic("tick");
                  onToolChange(id);
                  if (id === "highlighter" && color === INK_SWATCHES[0].hex) {
                    onColorChange(HIGHLIGHT_SWATCHES[0].hex);
                  }
                }}
                className={`grid size-10 place-items-center rounded-full transition-[background-color,transform] duration-150 active:scale-90 ${
                  tool === id ? "bg-lemon text-on-lemon" : "hover:bg-ink/8"
                }`}
              >
                <Icon className="size-4.5" strokeWidth={tool === id ? 2.2 : 1.8} />
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={() => {
                haptic("tick");
                onUndo();
              }}
              aria-label="Undo"
              className="grid size-9 place-items-center rounded-full transition-transform active:scale-90 disabled:opacity-30"
            >
              <Undo2Icon className="size-4" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={() => {
                haptic("tick");
                onRedo();
              }}
              aria-label="Redo"
              className="grid size-9 place-items-center rounded-full transition-transform active:scale-90 disabled:opacity-30"
            >
              <Redo2Icon className="size-4" />
            </button>
            {hasStrokes && (
              <button
                type="button"
                onClick={() => {
                  haptic("tick");
                  onClear();
                }}
                aria-label="Clear doodles on page"
                title="Clear doodles on page"
                className="grid size-9 place-items-center rounded-full text-red-600/80 transition-transform active:scale-90 dark:text-red-400"
              >
                <Trash2Icon className="size-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                haptic("tap");
                onDone();
              }}
              className="ml-1 flex h-9 items-center gap-1 rounded-full bg-lemon px-3.5 text-xs font-semibold text-on-lemon transition-[transform,filter] duration-150 hover:brightness-[0.97] active:scale-95"
            >
              <CheckIcon className="size-3.5" strokeWidth={2.5} /> Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
