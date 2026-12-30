"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDownIcon, ChevronUpIcon, GripHorizontalIcon, XIcon } from "lucide-react";
import {
  clampFocusCenter,
  lineFocusBandHeight,
  type LineFocusSize,
  type LineSpacing,
} from "@/lib/readerStyle";
import { haptic } from "@/lib/haptics";

/**
 * Reading ruler / line-focus overlay that dims the page above and below a clear horizontal window.
 * Curtains are pointer-events-none so text selection, word lookup, and page turns still work natively.
 * Drag the right-edge handle or press ArrowUp / ArrowDown to glide line by line.
 */
export function LineFocusOverlay({
  size,
  fontSizePct,
  spacing,
  dark,
  onClose,
}: {
  size: LineFocusSize;
  fontSizePct: number;
  spacing: LineSpacing;
  dark: boolean;
  onClose: () => void;
}) {
  const [centerRatio, setCenterRatio] = useState(0.42);
  const [dragging, setDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const bandHeight = lineFocusBandHeight(size, fontSizePct, spacing);

  const stepByLine = useCallback(
    (deltaLines: number) => {
      const h = containerRef.current?.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 800);
      const stepPx = Math.max(24, (17 * (fontSizePct / 100)) * (spacing === "snug" ? 1.45 : spacing === "airy" ? 1.85 : 1.6));
      setCenterRatio((prev) => clampFocusCenter(prev + (deltaLines * stepPx) / h));
    },
    [fontSizePct, spacing],
  );

  // Keyboard support: ArrowUp / ArrowDown move the focus window smoothly line by line
  useEffect(() => {
    if (size === "off") return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        stepByLine(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        stepByLine(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [size, stepByLine]);

  if (size === "off" || bandHeight <= 0) return null;

  const half = bandHeight / 2;
  const curtainBg = dark ? "rgba(0, 0, 0, 0.58)" : "rgba(28, 24, 16, 0.36)";
  const hairline = dark ? "rgba(229, 197, 90, 0.35)" : "rgba(224, 173, 0, 0.45)";

  const onHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    haptic("tick");
  };

  const onHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const nextRatio = (e.clientY - rect.top) / rect.height;
    setCenterRatio(clampFocusCenter(nextRatio));
  };

  const onHandlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    setDragging(false);
  };

  return (
    <div
      ref={containerRef}
      aria-label="Line focus reading ruler"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    >
      {/* Top dimmed curtain */}
      <div
        className="absolute inset-x-0 top-0"
        style={{
          height: `max(0px, calc(${centerRatio * 100}% - ${half}px))`,
          background: curtainBg,
          borderBottom: `1px solid ${hairline}`,
          transition: dragging ? "none" : "height 140ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      />

      {/* Bottom dimmed curtain */}
      <div
        className="absolute inset-x-0 bottom-0"
        style={{
          top: `min(100%, calc(${centerRatio * 100}% + ${half}px))`,
          background: curtainBg,
          borderTop: `1px solid ${hairline}`,
          transition: dragging ? "none" : "top 140ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      />

      {/* Right-edge tactile drag & step rail */}
      <div
        className="pointer-events-auto absolute right-2 z-20 flex -translate-y-1/2 flex-col items-center gap-0.5 rounded-full border p-1 shadow-sm backdrop-blur-md"
        style={{
          top: `${centerRatio * 100}%`,
          background: dark ? "rgba(38, 35, 28, 0.85)" : "rgba(255, 253, 245, 0.88)",
          borderColor: dark ? "rgba(255,255,255,0.12)" : "rgba(46,42,31,0.12)",
          color: dark ? "#D8CFBC" : "#2E2A1F",
          transition: dragging ? "none" : "top 140ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => {
            haptic("tick");
            stepByLine(-1);
          }}
          aria-label="Move line focus up"
          className="grid size-6 place-items-center rounded-full opacity-70 hover:opacity-100 active:scale-90"
        >
          <ChevronUpIcon className="size-3.5" />
        </button>

        <div
          role="slider"
          aria-label="Drag line focus position"
          aria-valuemin={14}
          aria-valuemax={86}
          aria-valuenow={Math.round(centerRatio * 100)}
          tabIndex={0}
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={onHandlePointerUp}
          onPointerCancel={onHandlePointerUp}
          className="grid size-7 cursor-grab touch-none place-items-center rounded-full active:cursor-grabbing"
          style={{ background: "rgba(245, 203, 46, 0.25)" }}
          title="Drag to move line focus"
        >
          <GripHorizontalIcon className="size-3.5" />
        </div>

        <button
          type="button"
          onClick={() => {
            haptic("tick");
            stepByLine(1);
          }}
          aria-label="Move line focus down"
          className="grid size-6 place-items-center rounded-full opacity-70 hover:opacity-100 active:scale-90"
        >
          <ChevronDownIcon className="size-3.5" />
        </button>

        <button
          type="button"
          onClick={() => {
            haptic("tick");
            onClose();
          }}
          aria-label="Turn off line focus"
          title="Turn off line focus"
          className="mt-0.5 grid size-6 place-items-center rounded-full opacity-55 hover:opacity-100 active:scale-90"
        >
          <XIcon className="size-3" />
        </button>
      </div>
    </div>
  );
}
