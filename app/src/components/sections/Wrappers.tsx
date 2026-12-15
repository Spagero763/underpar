"use client";

import { useId, useMemo, useState, type PointerEvent } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { scaleLinear } from "d3-scale";
import type { Live, OpenAiWrappers } from "@underpar/core/types";
import { Addr } from "@/components/ui/Addr";
import { Count } from "@/components/ui/Count";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { SourceLine } from "@/components/ui/SourceLine";
import { monthTicks, useBox } from "@/components/chart/util";
import { fmtCompactUsd, fmtDate, fmtMonth, fmtPct, fmtUsd } from "@/lib/format";
import { useLive } from "@/lib/useLive";
import styles from "./Wrappers.module.css";

function Band({ data }: { data: OpenAiWrappers }) {
  const reduced = useReducedMotion();
  const clip = useId();
  const [ref, box] = useBox<HTMLDivElement>({ w: 1100, h: 400 });
  const [at, setAt] = useState<number | null>(null);
  const narrow = box.w < 640;
  const m = { l: narrow ? 48 : 58, r: narrow ? 12 : 232, t: 18, b: 34 };
  const days = data.series;
  const priced = useMemo(
    () => data.wrappers.filter((w) => w.priceUsd !== null).sort((a, b) => (b.priceUsd as number) - (a.priceUsd as number)),
    [data.wrappers],
  );
  if (days.length < 2) return null;

  const t0 = Date.parse(`${days[0]!.date}T00:00:00Z`);
  const t1 = Date.parse(`${days[days.length - 1]!.date}T00:00:00Z`);
  const lo = Math.min(...days.map((d) => d.minUsd), ...priced.map((w) => w.priceUsd as number));
  const hi = Math.max(...days.map((d) => d.maxUsd), ...priced.map((w) => w.priceUsd as number));
  const pad = (hi - lo) * 0.08;
  const x = scaleLinear().domain([t0, t1]).range([m.l + 6, box.w - m.r]);
  const y = scaleLinear().domain([lo - pad, hi + pad]).range([box.h - m.b, m.t]);
  const xs = days.map((d) => x(Date.parse(`${d.date}T00:00:00Z`)));
  let strokes = "";
  days.forEach((d, i) => {
    strokes += `M${xs[i]!.toFixed(1)},${y(d.maxUsd).toFixed(1)}V${y(d.minUsd).toFixed(1)}`;
  });
  const ticks = y.ticks(5);
  const months = monthTicks(t0, t1);
  const cur = at === null ? null : days[at]!;

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * box.w;
    let best = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i]! - px) < Math.abs(xs[best]! - px)) best = i;
    setAt(best);
  };

  // labels at the right edge, pushed apart so they never sit on each other
  const labels = priced.map((w) => ({ w, y: y(w.priceUsd as number) }));
  for (let i = 1; i < labels.length; i++) {
    if (labels[i]!.y - labels[i - 1]!.y < 30) labels[i]!.y = labels[i - 1]!.y + 30;
  }

  return (
    <div className={styles.band} ref={ref}>
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${box.w} ${box.h}`}
        role="img"
        aria-label={`Cheapest and dearest OpenAI wrapper on each of ${days.length} days, ${fmtDate(days[0]!.date)} to ${fmtDate(
          days[days.length - 1]!.date,
        )}. The median distance between them is ${fmtPct(data.medianSpreadPct)}.`}
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setAt(null)}
      >
        <defs>
          <clipPath id={clip}>
            <motion.rect
              x="0"
              y="0"
              height={box.h}
              suppressHydrationWarning
              initial={reduced ? false : { width: m.l }}
              whileInView={{ width: box.w }}
              viewport={{ once: true, margin: "0px 0px -20% 0px" }}
              transition={reduced ? { duration: 0 } : { duration: 1.6, ease: [0.22, 0.9, 0.3, 1] }}
            />
          </clipPath>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={box.w - m.r} y1={y(v)} y2={y(v)} className={styles.grid} />
            <text x={m.l - 8} y={y(v) + 4} textAnchor="end" className={styles.axis}>
              {fmtUsd(v, 0)}
            </text>
          </g>
        ))}
        {months.map((t) => (
          <text key={t} x={x(t)} y={box.h - 10} className={styles.axis}>
            {fmtMonth(t)}
          </text>
        ))}
        <line x1={m.l} x2={box.w - m.r} y1={box.h - m.b} y2={box.h - m.b} className={styles.base} />

        <g clipPath={`url(#${clip})`}>
          <path d={strokes} className={styles.strokes} />
          {cur && at !== null ? (
            <path d={`M${xs[at]!.toFixed(1)},${y(cur.maxUsd).toFixed(1)}V${y(cur.minUsd).toFixed(1)}`} className={styles.strokeOn} />
          ) : null}
          {narrow
            ? null
            : labels.map(({ w, y: ly }) => (
                <g key={w.coingeckoId}>
                  <path
                    d={`M${(box.w - m.r + 4).toFixed(1)},${y(w.priceUsd as number).toFixed(1)}L${(box.w - m.r + 18).toFixed(1)},${ly.toFixed(1)}`}
                    className={styles.tie}
                  />
                  <text x={box.w - m.r + 24} y={ly + 1} className={styles.endValue}>
                    {fmtUsd(w.priceUsd as number, 0)}
                  </text>
                  <text x={box.w - m.r + 82} y={ly + 1} className={styles.endLabel}>
                    {w.issuer}
                  </text>
                </g>
              ))}
        </g>
      </svg>
      <p className={styles.readout} aria-live="off">
        {cur ? (
          <>
            <b>{fmtDate(cur.date)}</b> cheapest <span className="mono">{fmtUsd(cur.minUsd, 0)}</span>, dearest{" "}
            <span className="mono">{fmtUsd(cur.maxUsd, 0)}</span>, <span className="mono">{fmtPct(cur.spreadPct)}</span> apart across{" "}
            {cur.count} wrappers
          </>
        ) : (
          "Each stroke is one day, from the cheapest wrapper up to the dearest. Move over the chart to read a day."
        )}
      </p>
    </div>
  );
}

export function Wrappers({ initial }: { initial: Live<OpenAiWrappers> }) {
  const live = useLive("/api/wrappers", initial, 1_800_000);
  const data = live.value.data;
  const rows = [...data.wrappers].sort((a, b) => (b.priceUsd ?? 0) - (a.priceUsd ?? 0));

  return (
    <div className={styles.wrappers}>
      <div className={styles.lead}>
        <div className={styles.stat}>
          <p className="label">Dearest over cheapest, today</p>
          <p className={`display ${styles.figure}`}>
            {data.spreadNowPct === null ? <span className={styles.na}>not read</span> : <Count value={data.spreadNowPct} kind="pct" />}
          </p>
        </div>
        <div className={styles.stat}>
          <p className="label">Median over {data.daysCounted} days</p>
          <p className={`display ${styles.figure} ${styles.figureInk}`}>
            <Count value={data.medianSpreadPct} kind="pct" />
          </p>
        </div>
        <p className={styles.caveat}>
          <strong>Read this before the number.</strong> {data.unitCaveat} There is no listed share yet, so there is no par to
          hang these from. That arrives on listing day.
        </p>
      </div>

      <figure className={styles.figureWrap}>
        <Band data={data} />
      </figure>

      <div className={styles.tableHead}>
        <LiveBadge status={live.status} asOf={live.value.asOf} what="Prices read" />
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className="visually-hidden">Tokens that wrap OpenAI exposure, dearest first</caption>
          <thead>
            <tr>
              <th scope="col">Wrapper</th>
              <th scope="col">Price of one unit</th>
              <th scope="col">Traded in 24 h</th>
              <th scope="col">Value outstanding</th>
              <th scope="col">On Solana</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((w) => (
              <tr key={w.coingeckoId}>
                <th scope="row">
                  {w.issuer}
                  <span>{w.name}</span>
                </th>
                <td className="mono">{w.priceUsd === null ? "no price" : fmtUsd(w.priceUsd, 2)}</td>
                <td className="mono">{w.volume24hUsd === null ? "not given" : fmtCompactUsd(w.volume24hUsd)}</td>
                <td className="mono">{w.marketCapUsd === null ? "not given" : fmtCompactUsd(w.marketCapUsd)}</td>
                <td>
                  {w.solanaMint ? (
                    <>
                      <Addr value={w.solanaMint} label="Mint" />
                      <span className={styles.pool}>{w.tradableOnSolana ? "has a pool" : "no pool with reserves"}</span>
                    </>
                  ) : (
                    <span className={styles.pool}>no mint found</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SourceLine sources={live.value.sources} own="The spread and its median are our arithmetic on the daily prices." />
    </div>
  );
}
