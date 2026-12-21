"use client";

import { memo } from "react";
import { haptic } from "@/lib/haptics";
import { optionOutlineShadow } from "@/lib/readerStyle";
import { RITUAL_OPTIONS, ritualGoalId, type RitualGoal } from "@/lib/readingRitual";

/** Calm SVG circular progress ring for your soft personal daily reading rhythm. */
export const RitualRing = memo(function RitualRing({
  fraction,
  done = false,
  size = 24,
  strokeWidth = 2.75,
  trackColor = "rgba(127,127,127,0.22)",
}: {
  fraction: number;
  done?: boolean;
  size?: number;
  strokeWidth?: number;
  trackColor?: string;
}) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - clamped);

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      width={size}
      height={size}
      aria-hidden
      className="shrink-0 -rotate-90"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={trackColor}
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={done ? "var(--leaf)" : "#E0AD00"}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={dashOffset}
        className="transition-[stroke-dashoffset,stroke] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
      />
    </svg>
  );
});

/** Reusable soft daily rhythm selector (5 min / 10 min / 15 min / 1 chapter). */
export const RitualPicker = memo(function RitualPicker({
  goal,
  onChange,
  compact = false,
}: {
  goal: RitualGoal;
  onChange: (next: RitualGoal) => void;
  compact?: boolean;
}) {
  const activeId = ritualGoalId(goal);
  return (
    <div className="grid grid-cols-4 gap-2">
      {RITUAL_OPTIONS.map((opt) => {
        const selected = activeId === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={selected}
            onClick={() => {
              haptic("tick");
              onChange(opt.goal);
            }}
            className={`flex flex-col items-center justify-center rounded-2xl text-center transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95 ${
              compact ? "py-2.5" : "py-3"
            }`}
            style={{
              background: "rgba(127,127,127,0.12)",
              boxShadow: optionOutlineShadow(selected),
            }}
          >
            <span className="text-xs font-semibold sm:text-sm">{opt.label}</span>
            {!compact && <span className="mt-0.5 text-[10px] opacity-60">{opt.sublabel}</span>}
          </button>
        );
      })}
    </div>
  );
});
