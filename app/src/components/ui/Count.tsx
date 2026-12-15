"use client";

import { useEffect, useRef } from "react";
import { animate, useInView, useReducedMotion } from "framer-motion";
import { fmtInt, fmtNum, fmtPct, fmtPts, fmtRatio, fmtUsd } from "@/lib/format";
import { springCount } from "@/lib/motion";

export type CountKind = "ratio" | "pct" | "usd" | "int" | "pts" | "num";

function render(kind: CountKind, v: number, dp: number | undefined): string {
  switch (kind) {
    case "ratio":
      return fmtRatio(v, dp ?? 3);
    case "pct":
      return fmtPct(v, dp ?? 1);
    case "usd":
      return fmtUsd(v, dp);
    case "pts":
      return fmtPts(v, dp ?? 1);
    case "num":
      return fmtNum(v, dp ?? 2);
    default:
      return fmtInt(v);
  }
}

interface Props {
  value: number;
  kind: CountKind;
  dp?: number;
  /** where the first count starts; a ratio starts at par and falls to its value */
  from?: number;
  /** follow the value closely, for figures driven by a pointer */
  quick?: boolean;
  className?: string;
}

export function Count({ value, kind, dp, from, quick, className }: Props) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -8% 0px" });
  const at = useRef<number | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node || !inView) return;
    if (reduced) {
      at.current = value;
      node.textContent = render(kind, value, dp);
      return;
    }
    const start = at.current ?? from ?? (kind === "ratio" ? 1 : 0);
    const controls = animate(start, value, {
      type: "spring",
      ...(quick ? { stiffness: 320, damping: 34 } : springCount),
      onUpdate: (v) => {
        at.current = v;
        node.textContent = render(kind, v, dp);
      },
    });
    return () => controls.stop();
  }, [inView, value, reduced, from, kind, dp, quick]);

  return (
    <span ref={ref} className={className} style={{ fontVariantNumeric: "tabular-nums lining-nums" }}>
      {render(kind, value, dp)}
    </span>
  );
}
