"use client";

import { useId, useMemo } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { scaleLinear } from "d3-scale";
import type { DeskPair, OrderWire } from "@/lib/desk-types";
import { useBox } from "@/components/chart/util";
import { fmtNum, fmtRatio } from "@/lib/format";
import { springDrop } from "@/lib/motion";
import styles from "./Book.module.css";

export interface BookMark {
  label: string;
  price: number;
  tone: "live" | "ink";
}

interface Level {
  side: "ask" | "bid";
  price: number;
  shareEq: number;
  orders: OrderWire[];
}

function levels(orders: OrderWire[], side: "ask" | "bid"): Level[] {
  const map = new Map<string, Level>();
  for (const o of orders) {
    const key = o.price.toFixed(4);
    const hit = map.get(key);
    if (hit) {
      hit.shareEq += o.shareEq;
      hit.orders.push(o);
    } else {
      map.set(key, { side, price: o.price, shareEq: o.shareEq, orders: [o] });
    }
  }
  return [...map.values()];
}

interface Props {
  pair: DeskPair;
  asks: OrderWire[];
  bids: OrderWire[];
  marks?: BookMark[];
  selected?: string | null;
  /** called with every order resting at the level that was pressed */
  onPick?: (orders: OrderWire[]) => void;
  /** what to say in the middle when nothing rests */
  empty: string;
  height?: number;
}

export function Book({ pair, asks: askOrders, bids: bidOrders, marks = [], selected, onPick, empty, height = 340 }: Props) {
  const reduced = useReducedMotion();
  const hatch = useId();
  const [ref, box] = useBox<HTMLDivElement>({ w: 640, h: height });
  const asks = useMemo(() => levels(askOrders, "ask"), [askOrders]);
  const bids = useMemo(() => levels(bidOrders, "bid"), [bidOrders]);
  const all = [...asks, ...bids];
  const low = Math.min(1, ...all.map((l) => l.price), ...marks.map((m) => m.price));
  const high = Math.max(1, ...all.map((l) => l.price));
  const floor = Math.min(0.5, Math.floor((low - 0.04) * 10) / 10);
  const top = high > 1 ? 54 : 30;
  const y = scaleLinear().domain([floor, 1]).range([box.h - 30, top]);
  const mid = box.w / 2;
  const gutter = 46;
  const span = Math.max(40, mid - gutter - 70);
  const maxSize = Math.max(1e-9, ...all.map((l) => l.shareEq));
  const len = (l: Level) => Math.max(6, (l.shareEq / maxSize) * span);
  const grid = [0.9, 0.8, 0.7, 0.6].filter((v) => v > floor + 0.02);
  const none = all.length === 0;

  // A mark's label sits above its line unless a level or another label is already there; then it drops under.
  const taken = all.map((l) => y(Math.min(l.price, 1.12)) + 4);
  const markLabelY = marks.map((mk) => {
    const my = y(mk.price);
    const free = (v: number) => taken.every((t) => Math.abs(t - v) >= 13);
    const spot = [my - 6, my + 15, my - 19, my + 28].find(free) ?? my - 6;
    taken.push(spot);
    return spot;
  });

  return (
    <div className={styles.book} ref={ref} style={{ height }}>
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${box.w} ${box.h}`}
        role="img"
        aria-label={
          none
            ? `Order book for ${pair.lockedLabel}: no resting orders.`
            : `Order book for ${pair.lockedLabel}, hanging under par. Offers: ${asks
                .map((l) => `${fmtNum(l.shareEq, 2)} at ${fmtRatio(l.price)}`)
                .join(", ") || "none"}. Bids: ${bids.map((l) => `${fmtNum(l.shareEq, 2)} at ${fmtRatio(l.price)}`).join(", ") || "none"}.`
        }
      >
        <defs>
          <pattern id={hatch} width="3" height="12" patternUnits="userSpaceOnUse">
            <line x1="0.5" x2="0.5" y1="0" y2="12" stroke="var(--lock)" strokeWidth="1" />
          </pattern>
        </defs>
        {grid.map((v) => (
          <g key={v}>
            <line x1={gutter} x2={box.w} y1={y(v)} y2={y(v)} className={styles.grid} />
            <text x={gutter - 8} y={y(v) + 4} textAnchor="end" className={styles.axis}>
              {v.toFixed(2)}
            </text>
          </g>
        ))}
        <line x1="0" x2={box.w} y1={y(1)} y2={y(1)} className={styles.par} />
        <text x="0" y={y(1) - 9} className={styles.axisStrong}>
          1.00 par
        </text>
        <text x={mid - 12} y={y(1) - 9} textAnchor="end" className={styles.side}>
          Bids for the token
        </text>
        <text x={mid + 12} y={y(1) - 9} className={styles.side}>
          Offers of the token
        </text>
        <line x1={mid} x2={mid} y1={y(1)} y2={box.h - 30} className={styles.spine} />

        {marks.map((mk, i) => {
          const my = y(mk.price);
          return (
            <g key={mk.label}>
              <line x1={gutter} x2={box.w} y1={my} y2={my} className={mk.tone === "live" ? styles.markLive : styles.markInk} />
              <text x={box.w} y={markLabelY[i]} textAnchor="end" className={mk.tone === "live" ? styles.markLiveText : styles.markInkText}>
                {mk.label} {fmtRatio(mk.price)}
              </text>
            </g>
          );
        })}

        {all.map((l, i) => {
          const yy = y(Math.min(l.price, 1.12));
          const w = len(l);
          const x0 = l.side === "ask" ? mid : mid - w;
          const picked = l.orders.some((o) => o.address === selected);
          const label = `${fmtRatio(l.price)} · ${fmtNum(l.shareEq, l.shareEq >= 100 ? 0 : 2)}${l.orders.length > 1 ? ` (${l.orders.length})` : ""}`;
          // a plain plate under the label, so a mark line at the same price does not run between its figures
          const plate = label.length * 7.6 + 8;
          return (
            <g
              key={`${l.side}${l.price}`}
              data-level={l.side}
              className={`${onPick ? styles.pickable : ""} ${picked ? styles.picked : ""}`}
              onClick={onPick ? () => onPick(l.orders) : undefined}
            >
              <motion.rect
                x={x0}
                width={w}
                height="12"
                className={l.side === "ask" ? styles.ask : styles.bid}
                fill={l.side === "ask" ? `url(#${hatch})` : undefined}
                suppressHydrationWarning
                initial={reduced ? false : { y: y(1) - 6, opacity: 0 }}
                animate={{ y: yy - 6, opacity: 1 }}
                transition={reduced ? { duration: 0 } : { ...springDrop, delay: Math.min(i, 8) * 0.05 }}
              />
              <rect x={x0 - 4} y={yy - 14} width={w + 8} height="28" className={styles.hit} />
              <rect x={l.side === "ask" ? mid + w + 4 : mid - w - 4 - plate} y={yy - 8} width={plate} height="16" className={styles.plate} />
              <text
                x={l.side === "ask" ? mid + w + 8 : mid - w - 8}
                y={yy + 4}
                textAnchor={l.side === "ask" ? "start" : "end"}
                className={styles.levelText}
              >
                {label}
              </text>
            </g>
          );
        })}

        <text x={gutter} y={box.h - 8} className={styles.axis}>
          {box.w < 480 ? `price in ${pair.ticker} · size in share-equivalents` : `price in ${pair.ticker} per share-equivalent · size in share-equivalents`}
        </text>
      </svg>
      {none ? <p className={styles.empty}>{empty}</p> : null}
    </div>
  );
}
