"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

export interface Pt {
  x: number;
  y: number;
}

export interface Box {
  w: number;
  h: number;
}

/** Size of an element, with the size the server assumed until the first measurement. */
export function useBox<T extends HTMLElement>(fallback: Box): [RefObject<T | null>, Box, boolean] {
  const ref = useRef<T>(null);
  const [box, setBox] = useState(fallback);
  const [measured, setMeasured] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r || r.width === 0) return;
      setBox((prev) => (Math.abs(prev.w - r.width) < 0.5 && Math.abs(prev.h - r.height) < 0.5 ? prev : { w: r.width, h: r.height }));
      setMeasured(true);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return [ref, box, measured];
}

export function linePath(pts: Pt[]): string {
  let d = "";
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    d += `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }
  return d;
}

/** Holds each value until the next point, then steps. */
export function stepPath(pts: Pt[]): string {
  let d = "";
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (i === 0) d += `M${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    else d += `H${p.x.toFixed(1)}V${p.y.toFixed(1)}`;
  }
  return d;
}

export function yAt(pts: Pt[], x: number): number | null {
  if (pts.length === 0) return null;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (x < first.x || x > last.x) return null;
  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid]!.x <= x) lo = mid;
    else hi = mid;
  }
  const a = pts[lo]!;
  const b = pts[hi]!;
  if (b.x === a.x) return a.y;
  return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
}

/** Vertical rules from `top` down to the trace: each one is the distance under par at that moment. */
export function hatchPath(pts: Pt[], top: number, spacing: number): string {
  if (pts.length < 2) return "";
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  let d = "";
  for (let x = Math.ceil(first.x / spacing) * spacing; x <= last.x; x += spacing) {
    const y = yAt(pts, x);
    if (y === null || y - top < 0.75) continue;
    d += `M${x.toFixed(1)},${top.toFixed(1)}V${y.toFixed(1)}`;
  }
  return d;
}

export function nearestIndex(xs: number[], x: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < xs.length; i++) {
    const d = Math.abs(xs[i]! - x);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export const DAY = 86_400_000;

export function monthTicks(from: number, to: number): number[] {
  const out: number[] = [];
  const d = new Date(from);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  while (t <= to) {
    out.push(t);
    const n = new Date(t);
    t = Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1);
  }
  return out;
}
