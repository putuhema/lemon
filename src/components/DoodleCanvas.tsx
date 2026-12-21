"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EraserIcon, HighlighterIcon, PenToolIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import { haptic } from "@/lib/haptics";
import { hitTestStroke, roundPoint, simplifyPoints, strokeToSvgPath, strokeViewWidth } from "@/lib/ink";
import { HIGHLIGHT_SWATCHES, INK_SWATCHES } from "@/lib/notetaking";
import { makeId } from "@/lib/notesStore";
import type { InkPoint, InkStroke } from "@/lib/types";

export type StudioTool = "pen" | "highlighter" | "eraser" | "sticky";

/** Lightweight read-only SVG renderer for doodle strokes (handles highlighter blend + smooth curves). */
export const DoodleSvg = memo(function DoodleSvg({
  strokes,
  aspect = 0.56,
  dark = false,
  className = "size-full",
}: {
  strokes: readonly InkStroke[];
  aspect?: number;
  dark?: boolean;
  className?: string;
}) {
  const vh = Math.max(100, Math.round(1000 * aspect));
  // Render highlighters beneath ink pen strokes, just like real paper, and memoize path strings
  const { highlighters, pens } = useMemo(() => {
    const h: Array<{ id: string; d: string; color: string; w: number }> = [];
    const p: Array<{ id: string; d: string; color: string; w: number }> = [];
    for (let i = 0; i < strokes.length; i++) {
      const s = strokes[i];
      const item = {
        id: s.id,
        d: strokeToSvgPath(s.points, 1000, vh),
        color: s.color,
        w: strokeViewWidth(s),
      };
      if (s.tool === "highlighter") h.push(item);
      else p.push(item);
    }
    return { highlighters: h, pens: p };
  }, [strokes, vh]);

  return (
    <svg
      viewBox={`0 0 1000 ${vh}`}
      preserveAspectRatio="none"
      aria-hidden
      className={className}
    >
      {highlighters.length > 0 && (
        <g style={{ mixBlendMode: dark ? "screen" : "multiply" }}>
          {highlighters.map((s) => (
            <path
              key={s.id}
              d={s.d}
              fill="none"
              stroke={s.color}
              strokeWidth={s.w}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={dark ? 0.38 : 0.44}
            />
          ))}
        </g>
      )}
      {pens.length > 0 && (
        <g>
          {pens.map((s) => {
            const strokeColor = dark && s.color.toLowerCase() === "#2e2a1f" ? "#EEE6D3" : s.color;
            return (
              <path
                key={s.id}
                d={s.d}
                fill="none"
                stroke={strokeColor}
                strokeWidth={s.w}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })}
        </g>
      )}
    </svg>
  );
});

/**
 * Interactive freehand drawing overlay placed over a PDF page, Article, or EPUB page.
 * Non-blocking when `active` is false; 1:1 pointer-captured drawing & stroke-erasing when active.
 */
export function DoodleOverlay({
  strokes,
  partnerStrokes = [],
  active,
  tool,
  color,
  size,
  dark = false,
  onChange,
  className = "",
}: {
  strokes: InkStroke[];
  partnerStrokes?: InkStroke[];
  active: boolean;
  tool: "pen" | "highlighter" | "eraser";
  color: string;
  size: number;
  dark?: boolean;
  onChange: (next: InkStroke[]) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState(1.294);
  const [live, setLive] = useState<InkStroke | null>(null);
  const liveRef = useRef<InkStroke | null>(null);
  const strokesRef = useRef(strokes);
  useEffect(() => {
    strokesRef.current = strokes;
  }, [strokes]);
  const pointerIdRef = useRef<number | null>(null);
  const erasingRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 10 && r.height > 10) setAspect(r.height / r.width);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const toNorm = useCallback((clientX: number, clientY: number): InkPoint | null => {
    const el = ref.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return roundPoint((clientX - r.left) / r.width, (clientY - r.top) / r.height);
  }, []);

  const eraseAt = useCallback(
    (pt: InkPoint) => {
      const current = strokesRef.current;
      const filtered = current.filter((s) => !hitTestStroke(s, pt[0], pt[1], 0.026, aspect));
      if (filtered.length !== current.length) {
        haptic("tick");
        strokesRef.current = filtered;
        onChange(filtered);
      }
    },
    [aspect, onChange],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!active) return;
    // Ignore secondary buttons on mouse
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Multi-touch protection: ignore second finger while drawing
    if (pointerIdRef.current !== null) return;
    const pt = toNorm(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    e.stopPropagation();
    pointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    if (tool === "eraser") {
      erasingRef.current = true;
      eraseAt(pt);
      return;
    }

    const stroke: InkStroke = {
      id: makeId(),
      tool,
      color,
      size,
      points: [pt],
    };
    liveRef.current = stroke;
    setLive(stroke);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    const pt = toNorm(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    if (erasingRef.current) {
      eraseAt(pt);
      return;
    }
    const cur = liveRef.current;
    if (!cur) return;
    const last = cur.points[cur.points.length - 1];
    const dx = pt[0] - last[0];
    const dy = (pt[1] - last[1]) * aspect;
    if (dx * dx + dy * dy < 0.000004) return;
    const next: InkStroke = { ...cur, points: [...cur.points, pt] };
    liveRef.current = next;
    setLive(next);
  };

  const finishStroke = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    pointerIdRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    if (erasingRef.current) {
      erasingRef.current = false;
      return;
    }
    const cur = liveRef.current;
    liveRef.current = null;
    setLive(null);
    if (!cur) return;
    const simplified: InkStroke = {
      ...cur,
      points: simplifyPoints(cur.points, cur.tool === "highlighter" ? 0.0024 : 0.0016),
    };
    const next = [...strokesRef.current, simplified];
    strokesRef.current = next;
    onChange(next);
  };

  const committedStrokes = useMemo(
    () => (partnerStrokes.length === 0 ? strokes : [...partnerStrokes, ...strokes]),
    [partnerStrokes, strokes],
  );
  const liveStrokes = useMemo(() => (live ? [live] : null), [live]);

  return (
    <div
      ref={ref}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
      className={`absolute inset-0 select-none ${
        active
          ? `pointer-events-auto touch-none ${tool === "eraser" ? "cursor-cell" : "cursor-crosshair"}`
          : "pointer-events-none"
      } ${className}`}
    >
      {committedStrokes.length > 0 && <DoodleSvg strokes={committedStrokes} aspect={aspect} dark={dark} />}
      {liveStrokes && (
        <DoodleSvg strokes={liveStrokes} aspect={aspect} dark={dark} className="pointer-events-none absolute inset-0 size-full" />
      )}
    </div>
  );
}

/**
 * Self-contained warm dot-grid sketchpad for attaching doodles inside notes, stickies, and notebook pages.
 */
export function DoodlePad({
  strokes,
  onChange,
  dark = false,
  height = 190,
}: {
  strokes: InkStroke[];
  onChange: (next: InkStroke[]) => void;
  dark?: boolean;
  height?: number;
}) {
  const [tool, setTool] = useState<"pen" | "highlighter" | "eraser">("pen");
  const [color, setColor] = useState<string>(INK_SWATCHES[0].hex);
  const [size, setSize] = useState<number>(4);

  const palette = tool === "highlighter" ? HIGHLIGHT_SWATCHES : INK_SWATCHES;

  const pickTool = (next: "pen" | "highlighter" | "eraser") => {
    haptic("tick");
    setTool(next);
    if (next === "highlighter" && color === INK_SWATCHES[0].hex) {
      setColor(HIGHLIGHT_SWATCHES[0].hex);
    }
  };

  return (
    <div className="space-y-2">
      <div
        className={`relative overflow-hidden rounded-2xl border ${
          dark ? "border-white/10 bg-[#1e1b15]" : "border-ink/10 bg-[#fffdf5]"
        }`}
        style={{
          height,
          backgroundImage: dark
            ? "radial-gradient(rgba(238,230,211,0.14) 1px, transparent 1px)"
            : "radial-gradient(rgba(46,42,31,0.12) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      >
        {strokes.length === 0 && (
          <p className="pointer-events-none absolute inset-0 grid place-items-center text-xs text-muted/70">
            Sketch or doodle highlight here…
          </p>
        )}
        <DoodleOverlay
          strokes={strokes}
          active
          tool={tool}
          color={color}
          size={size}
          dark={dark}
          onChange={onChange}
        />
      </div>

      {/* Compact tool strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-full bg-ink/5 p-0.5">
          {(
            [
              ["pen", PenToolIcon, "Pen"],
              ["highlighter", HighlighterIcon, "Highlighter"],
              ["eraser", EraserIcon, "Eraser"],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => pickTool(id)}
              aria-label={label}
              aria-pressed={tool === id}
              className={`grid size-8 place-items-center rounded-full transition-[background-color,transform] duration-150 active:scale-90 ${
                tool === id ? "bg-lemon text-on-lemon" : "text-muted hover:text-ink"
              }`}
            >
              <Icon className="size-4" />
            </button>
          ))}
        </div>

        {/* Swatches */}
        {tool !== "eraser" && (
          <div className="flex items-center gap-1.5">
            {palette.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={s.label}
                onClick={() => {
                  haptic("tick");
                  setColor(s.hex);
                }}
                className="size-5 rounded-full transition-transform duration-150 active:scale-90"
                style={{
                  background: dark && s.id === "ink" ? "#EEE6D3" : s.hex,
                  boxShadow:
                    color === s.hex
                      ? "0 0 0 2px var(--paper), 0 0 0 3.5px #E0AD00"
                      : "inset 0 0 0 1px rgba(127,127,127,0.3)",
                }}
              />
            ))}
          </div>
        )}

        {/* Size + Undo + Clear */}
        <div className="flex items-center gap-1">
          {tool !== "eraser" && (
            <div className="mr-1 flex items-center gap-1">
              {[2.6, 4.5, 7.5].map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-label={`Stroke size ${w}`}
                  onClick={() => {
                    haptic("tick");
                    setSize(w);
                  }}
                  className={`grid size-6 place-items-center rounded-full ${size === w ? "bg-ink/10" : ""}`}
                >
                  <span
                    className="rounded-full bg-current"
                    style={{ width: Math.round(w * 1.4), height: Math.round(w * 1.4) }}
                  />
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            disabled={strokes.length === 0}
            aria-label="Undo stroke"
            onClick={() => {
              haptic("tick");
              onChange(strokes.slice(0, -1));
            }}
            className="grid size-8 place-items-center rounded-full bg-ink/5 text-muted active:scale-90 disabled:opacity-35"
          >
            <Undo2Icon className="size-4" />
          </button>
          <button
            type="button"
            disabled={strokes.length === 0}
            aria-label="Clear doodle"
            onClick={() => {
              haptic("tick");
              onChange([]);
            }}
            className="grid size-8 place-items-center rounded-full bg-ink/5 text-muted active:scale-90 disabled:opacity-35"
          >
            <Trash2Icon className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
