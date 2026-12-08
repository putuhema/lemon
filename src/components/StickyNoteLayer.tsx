"use client";

import { useRef, useState } from "react";
import { PenToolIcon, StickyNoteIcon } from "lucide-react";
import { haptic } from "@/lib/haptics";
import { clamp01 } from "@/lib/ink";
import { resolveStickyPalette } from "@/lib/notetaking";
import type { StickyNote } from "@/lib/types";

/**
 * Renders tactile folded-corner sticky note pins directly on a PDF page, Article, or EPUB page.
 * - Tap anywhere when `placing` is true to drop a new sticky note right at that (x, y) spot.
 * - Drag your own sticky pins with pointer capture to reposition them smoothly on the page.
 * - Tap any sticky pin to inspect or edit it.
 */
export function StickyNoteLayer({
  stickies,
  meId,
  colorOf,
  placing,
  dark = false,
  onPlaceAt,
  onOpen,
  onMove,
}: {
  stickies: StickyNote[];
  meId: string;
  colorOf: (readerId: string) => string;
  placing: boolean;
  dark?: boolean;
  onPlaceAt?: (x: number, y: number) => void;
  onOpen: (sticky: StickyNote) => void;
  onMove: (id: string, x: number, y: number) => void;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<{ id: string; x: number; y: number } | null>(null);
  const dragRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
    x: number;
    y: number;
  } | null>(null);

  const handleLayerTap = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!placing || !onPlaceAt) return;
    if (e.target !== layerRef.current) return;
    const r = layerRef.current.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(0.92, Math.max(0.08, (e.clientX - r.left) / r.width));
    const y = Math.min(0.92, Math.max(0.06, (e.clientY - r.top) / r.height));
    haptic("tap");
    onPlaceAt(Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000);
  };

  return (
    <div
      ref={layerRef}
      onPointerDown={handleLayerTap}
      className={`absolute inset-0 z-[5] ${placing ? "pointer-events-auto cursor-copy touch-none" : "pointer-events-none"}`}
    >
      {stickies.map((s) => {
        const pal = resolveStickyPalette(s.color);
        const isMine = s.reader_id === meId;
        const pos = dragging?.id === s.id ? dragging : { x: s.x, y: s.y };
        const preview = s.body.replace(/^\s*-\s*\[[ xX]\]\s*/gm, "").trim();

        return (
          <button
            key={s.id}
            type="button"
            aria-label={preview ? `Sticky note: ${preview.slice(0, 60)}` : "Sticky note"}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (!isMine) return;
              dragRef.current = {
                id: s.id,
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                moved: false,
                x: s.x,
                y: s.y,
              };
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {}
            }}
            onPointerMove={(e) => {
              const d = dragRef.current;
              const box = layerRef.current?.getBoundingClientRect();
              if (!d || d.id !== s.id || d.pointerId !== e.pointerId || !box) return;
              const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
              if (!d.moved && dist < 6) return;
              d.moved = true;
              const nx = Math.round(clamp01((e.clientX - box.left) / box.width) * 1000) / 1000;
              const ny = Math.round(clamp01((e.clientY - box.top) / box.height) * 1000) / 1000;
              d.x = Math.min(0.94, Math.max(0.06, nx));
              d.y = Math.min(0.94, Math.max(0.05, ny));
              setDragging({ id: s.id, x: d.x, y: d.y });
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              const d = dragRef.current;
              if (d && d.id === s.id) {
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {}
                dragRef.current = null;
                setDragging(null);
                if (d.moved) {
                  haptic("tick");
                  onMove(s.id, d.x, d.y);
                  return;
                }
              }
              haptic("tick");
              onOpen(s);
            }}
            onPointerCancel={() => {
              dragRef.current = null;
              setDragging(null);
            }}
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex max-w-[152px] items-center gap-1.5 rounded-xl rounded-br-[4px] px-2.5 py-1.5 text-left shadow-sm transition-transform duration-150 ease-out active:scale-95"
            style={{
              left: `${pos.x * 100}%`,
              top: `${pos.y * 100}%`,
              background: dark ? pal.darkBg : pal.bg,
              color: dark ? "#eee6d3" : "#2e2a1f",
              border: `1px solid ${dark ? pal.darkBorder : pal.border}`,
              touchAction: isMine ? "none" : "manipulation",
              zIndex: dragging?.id === s.id ? 20 : 6,
            }}
          >
            {/* Tiny folded corner */}
            <span
              aria-hidden
              className="pointer-events-none absolute right-0 bottom-0 size-2.5"
              style={{
                background: `linear-gradient(135deg, ${dark ? pal.darkFold : pal.fold} 48%, transparent 50%)`,
                borderTopLeftRadius: 3,
              }}
            />
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ background: colorOf(s.reader_id) }}
            />
            {s.emoji ? (
              <span className="shrink-0 text-xs leading-none">{s.emoji}</span>
            ) : (
              <StickyNoteIcon className="size-3.5 shrink-0 opacity-70" style={{ color: pal.accent }} />
            )}
            <span className="min-w-0 flex-1 truncate font-serif text-[11.5px] leading-tight">
              {preview || (s.doodle?.length ? "Doodle" : "Note")}
            </span>
            {s.doodle && s.doodle.length > 0 && <PenToolIcon className="size-3 shrink-0 opacity-55" />}
          </button>
        );
      })}
    </div>
  );
}
