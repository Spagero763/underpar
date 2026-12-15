"use client";

import { motion, useReducedMotion } from "framer-motion";
import { scaleLinear } from "d3-scale";
import type { CompanyKey, FundingHistory, HedgeCost, Source } from "@underpar/core/types";
import { Fig } from "@/components/ui/Fig";
import { Leader } from "@/components/ui/Leader";
import { SourceLine } from "@/components/ui/SourceLine";
import { useBox } from "@/components/chart/util";
import { fmtDate, fmtDayMonth, fmtPct, fmtPts, fmtUsd } from "@/lib/format";
import { springDrop } from "@/lib/motion";
import ui from "@/components/ui/ui.module.css";
import styles from "./CarryRecord.module.css";

export interface HedgedRecord {
  name: string;
  starts: { from: string; pts: number }[];
  end: string;
  minPts: number;
  medianPts: number;
  maxPts: number;
  ahead: number;
  sources: Source[];
}

/** One tick per start day: above the line the hedged pair came out ahead, below it behind. */
function Starts({ record, reach }: { record: HedgedRecord; reach: [number, number] }) {
  const reduced = useReducedMotion();
  const [ref, box] = useBox<HTMLDivElement>({ w: 420, h: 170 });
  const y = scaleLinear().domain(reach).range([box.h - 22, 8]);
  const left = 44;
  const step = Math.min(22, (box.w - left - 112) / Math.max(1, record.starts.length));
  const zero = y(0);
  const first = record.starts[0];
  const last = record.starts[record.starts.length - 1];
  const medY = y(record.medianPts);
  const endX = left + record.starts.length * step;
  return (
    <div className={styles.starts} ref={ref}>
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${box.w} ${box.h}`}
        role="img"
        aria-label={`${record.name}: result of the hedged pair for each start day, in points: ${record.starts
          .map((s) => `${fmtDayMonth(s.from)} ${s.pts.toFixed(1)}`)
          .join(", ")}.`}
      >
        {[20, 10, -10].filter((v) => v > reach[0] && v < reach[1]).map((v) => (
          <g key={v}>
            <line x1={left - 6} x2={box.w} y1={y(v)} y2={y(v)} className={styles.grid} />
            <text x={left - 10} y={y(v) + 4} textAnchor="end" className={styles.axis}>
              {v > 0 ? `+${v}` : v}
            </text>
          </g>
        ))}
        <line x1={left - 6} x2={box.w} y1={zero} y2={zero} className={styles.zero} />
        <text x={left - 10} y={zero + 4} textAnchor="end" className={styles.axisStrong}>
          0
        </text>
        {record.starts.map((s, i) => {
          const x = left + i * step + step / 2;
          return (
            <motion.line
              key={s.from}
              x1={x}
              x2={x}
              y1={zero}
              className={s.pts >= 0 ? styles.tickUp : styles.tickDown}
              suppressHydrationWarning
              initial={reduced ? false : { y2: zero }}
              whileInView={{ y2: y(s.pts) }}
              viewport={{ once: true, margin: "0px 0px -12% 0px" }}
              transition={reduced ? { duration: 0 } : { ...springDrop, delay: i * 0.04 }}
            />
          );
        })}
        <line x1={left} x2={endX + 8} y1={medY} y2={medY} className={styles.median} />
        <text x={endX + 12} y={medY + 4} className={styles.axisStrong}>
          median {fmtPts(record.medianPts)}
        </text>
        {first && last ? (
          <>
            <text x={left} y={box.h - 4} className={styles.axis}>
              started {fmtDayMonth(first.from)}
            </text>
            <text x={endX} y={box.h - 4} textAnchor="end" className={styles.axis}>
              {fmtDayMonth(last.from)}
            </text>
          </>
        ) : null}
      </svg>
    </div>
  );
}

interface Props {
  records: Record<CompanyKey, HedgedRecord>;
  funding: Record<CompanyKey, FundingHistory[]>;
  names: Record<CompanyKey, string>;
  company: CompanyKey;
  /** the plan outcome for the size on the slider, on each venue with a funding record */
  costs: HedgeCost[];
  unhedgedPts: number;
  days: number;
  sizeUsd: number;
}

export function CarryRecord({ records, funding, names, company, costs, unhedgedPts, days, sizeUsd }: Props) {
  const order = (Object.keys(records) as CompanyKey[]).sort((a, b) => records[b].starts.length - records[a].starts.length);
  const all = order.flatMap((c) => records[c].starts.map((s) => s.pts));
  const reach: [number, number] = [Math.min(-4, Math.floor(Math.min(...all) / 5) * 5), Math.max(4, Math.ceil(Math.max(...all) / 5) * 5)];
  const rates = (Object.keys(funding) as CompanyKey[]).flatMap((c) => funding[c].map((f) => ({ c, f })));

  return (
    <div className={styles.record}>
      <div className={styles.head}>
        <h3 className="display">What the hedged pair has done so far</h3>
        <p>
          Long the token, short the same dollars of the share, started on each day of the first weeks after a listing and held
          to the last daily reading. It paid on one listing and not, so far, on the other.
        </p>
      </div>

      <div className={styles.panels}>
        {order.map((c) => {
          const r = records[c];
          return (
            <article key={c} className={styles.panel}>
              <h4 className="label">
                {r.name}, held to {fmtDate(r.end)}
              </h4>
              <p className={`display ${styles.count}`}>
                {r.ahead} of {r.starts.length}
                <span>start days ahead</span>
              </p>
              <Starts record={r} reach={reach} />
              <p className={ui.fine}>
                From <span className="mono">{fmtPts(r.minPts)}</span> to <span className="mono">{fmtPts(r.maxPts)}</span>, before funding and
                fees.
              </p>
              <SourceLine sources={r.sources} own="The pair result for each start day is our arithmetic on the daily prices." />
            </article>
          );
        })}

        <article className={styles.panel}>
          <h4 className="label">What the short itself costs</h4>
          <dl className={styles.rates}>
            {rates.map(({ c, f }) => (
              <Leader key={`${c}${f.venue}`} label={`${names[c]} on ${f.venue}`}>
                <Fig source={f.source} note={`Mean of ${f.periods} funding payments over ${Math.round(f.hours / 24)} days, scaled to a year by us.`}>
                  <span className="mono">
                    {f.annualisedPct < 0 ? "pays" : "earns"} {fmtPct(Math.abs(f.annualisedPct))} a year
                  </span>
                </Fig>
              </Leader>
            ))}
          </dl>
          {costs.length > 0 ? (
            <>
              <p className={styles.costLine}>
                {fmtUsd(sizeUsd, 0)} of {names[company]}, held {days} days to the end of the plan, if the plan holds:
              </p>
              <dl className={styles.rates}>
                <Leader label="No short">
                  <span className="mono">{fmtPts(unhedgedPts)}</span>
                </Leader>
                {costs.map((h) => (
                  <Leader key={h.venue} label={`Short on ${h.venue}`}>
                    <span className="mono">{fmtPts(h.netPts)}</span>
                  </Leader>
                ))}
              </dl>
            </>
          ) : null}
          <p className={ui.fine}>
            Funding rates move every hour. These are means over the stated span, not a forecast. Only Hyperliquid and Binance
            publish a history; the Solana venues show a current rate only.
          </p>
        </article>
      </div>
    </div>
  );
}
