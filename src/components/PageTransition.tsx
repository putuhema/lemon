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

/**
 * Runs a GPU-composited soft paper-edge shadow sweep across the reader viewport
 * synchronized with foliate's slide animation, giving page turns tactile Apple Books depth.
 */
export function playPageTurnShadow(
  host: HTMLElement | null,
  direction: "next" | "prev",
  dark: boolean,
) {
  if (!host || prefersReducedMotion()) return;
  const parent = host.parentElement;
  if (!parent || typeof document === "undefined") return;

  let sweep = parent.querySelector<HTMLDivElement>(":scope > [data-page-shadow]");
  if (!sweep) {
    sweep = document.createElement("div");
    sweep.setAttribute("data-page-shadow", "");
    sweep.setAttribute("aria-hidden", "true");
    sweep.style.cssText =
      "position:absolute;inset:0;pointer-events:none;z-index:5;will-change:transform,opacity;";
    parent.appendChild(sweep);
  }

  for (const anim of sweep.getAnimations?.() ?? []) {
    anim.cancel();
  }

  const edge = dark ? "rgba(0,0,0,0.42)" : "rgba(46,42,31,0.16)";
  const mid = dark ? "rgba(0,0,0,0.14)" : "rgba(46,42,31,0.05)";
  // Soft vertical fold shadow that trails the turning sheet edge
  sweep.style.background =
    direction === "next"
      ? `linear-gradient(90deg, transparent 0%, ${mid} 42%, ${edge} 50%, transparent 56%)`
      : `linear-gradient(90deg, transparent 44%, ${edge} 50%, ${mid} 58%, transparent 100%)`;

  const fromX = direction === "next" ? "55%" : "-55%";
  const toX = direction === "next" ? "-55%" : "55%";

  sweep.animate(
    [
      { transform: `translate3d(${fromX},0,0)`, opacity: 0.9 },
      { transform: "translate3d(0,0,0)", opacity: 1, offset: 0.45 },
      { transform: `translate3d(${toX},0,0)`, opacity: 0 },
    ],
    {
      duration: 300,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      fill: "forwards",
    },
  );
}
