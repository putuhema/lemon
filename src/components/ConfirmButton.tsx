"use client";

import { useEffect, useState, type ReactNode } from "react";
import { haptic } from "@/lib/haptics";

export const CONFIRM_TIMEOUT_MS = 3000;

/** Pure two-tap confirm state machine: a stray single tap arms, never confirms; timeout disarms. */
export function stepConfirm(
  armed: boolean,
  event: "tap" | "timeout",
): { armed: boolean; confirmed: boolean } {
  if (event === "timeout") return { armed: false, confirmed: false };
  return armed ? { armed: false, confirmed: true } : { armed: true, confirmed: false };
}

/** A button that asks "Tap again" before it acts, so a stray tap can't delete something. */
export function ConfirmButton({
  onConfirm,
  children,
  confirmLabel = "Tap again to delete",
  className = "",
  ariaLabel,
}: {
  onConfirm: () => void;
  children: ReactNode;
  confirmLabel?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(stepConfirm(true, "timeout").armed), CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [armed]);

  return (
    <button
      type="button"
      aria-label={armed ? confirmLabel : ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        const next = stepConfirm(armed, "tap");
        setArmed(next.armed);
        if (next.confirmed) {
          haptic("success");
          onConfirm();
        } else {
          haptic("tap");
        }
      }}
      className={`${className} whitespace-nowrap transition-colors ${armed ? "!bg-red-600 !text-white" : ""}`}
    >
      {armed ? confirmLabel : children}
    </button>
  );
}
