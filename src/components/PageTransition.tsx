"use client";

import type { PageTransition } from "@/lib/readerStyle";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/**
 * Runs a GPU-composited `fade` transition directly on the reader host element.
 * `slide` is handled natively by the patched foliate paginator; `none` snaps immediately.
 */
export function playPageTransition(host: HTMLElement | null, mode: PageTransition) {
  if (!host || typeof host.animate !== "function") return;
  if (mode !== "fade") return;

  for (const anim of host.getAnimations?.() ?? []) {
    anim.cancel();
  }

  if (prefersReducedMotion()) {
    host.animate([{ opacity: 0.72 }, { opacity: 1 }], {
      duration: 120,
      easing: "ease-out",
    });
    return;
  }

  host.animate(
    [
      { opacity: 0, transform: "scale(0.992)" },
      { opacity: 1, transform: "scale(1)" },
    ],
    {
      duration: 240,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    },
  );
}
