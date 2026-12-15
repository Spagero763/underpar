"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { scaleLinear } from "d3-scale";
import { holderChoices } from "@underpar/core/math";
import type { CompanyKey, HolderChoice, LedgerRow, Source } from "@underpar/core/types";
import { Fig } from "@/components/ui/Fig";
import { Leader } from "@/components/ui/Leader";
import { useBox } from "@/components/chart/util";
import { holderInput } from "@/lib/carry";
import { fmtDate, fmtInt, fmtNum, fmtPct, fmtRatio, fmtUsd } from "@/lib/format";
import { springLayout } from "@/lib/motion";
import ui from "@/components/ui/ui.module.css";
import carry from "./Carry.module.css";
import styles from "./HolderWays.module.css";

export interface HolderCount {
  name: string;
  withBalance: number;
  over100: number;
  over1000: number;
  source: Source;
}

const SHORT: Record<HolderChoice["key"], string> = {
  sellNow: "Sell now",
  restOrder: "Rest an order",
  convertAtPlanEnd: "Convert at the end of the plan",
};

function Drops({ choices, ticker }: { choices: HolderChoice[]; ticker: string }) {
  const reduced = useReducedMotion();
  const [ref, box] = useBox<HTMLDivElement>({ w: 900, h: 208 });
  const low = Math.min(...choices.map((c) => c.netRatioOfPar));
  const floor = Math.min(0.5, Math.floor(low * 10) / 10);
  const top = 30;
  const y = scaleLinear().domain([floor, 1]).range([box.h - 12, top]);
  const colW = box.w / choices.length;
  const move = reduced ? { duration: 0 } : springLayout;
  return (
    <div className={styles.drops} ref={ref}>
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${box.w} ${box.h}`}
        role="img"
        aria-label={`What a holder keeps per share-equivalent, in ${ticker}, hanging under par: ${choices
          .map((c) => `${SHORT[c.key]} ${fmtRatio(c.netRatioOfPar)}`)
          .join(", ")}.`}
      >
        {[0.9, 0.8, 0.7, 0.6].filter((v) => v > floor + 0.02).map((v) => (
          <line key={v} x1="0" x2={box.w} y1={y(v)} y2={y(v)} className={styles.grid} />
        ))}
        <line x1="0" x2={box.w} y1={top} y2={top} className={styles.par} />
        <text x={box.w} y={top - 9} textAnchor="end" className={styles.axisStrong}>
          1.00 par
        </text>
        {choices.map((c, i) => {
          const cx = colW * i + 18;
          const w = 13;
          return (
            <g key={c.key}>
              <motion.line x1={cx} x2={cx} y1={top} className={styles.line} initial={false} animate={{ y2: y(c.netRatioOfPar) }} transition={move} />
              <motion.g initial={false} animate={{ y: y(c.netRatioOfPar) }} transition={move}>
                <path d={`M${cx - w / 2},0h${w}l${w * 0.35},${w * 1.1}h${-w * 1.7}z`} className={c.key === "restOrder" ? styles.weightLive : styles.weight} />
                <text x={cx + w + 8} y={w * 0.95} className={styles.value}>
                  {fmtRatio(c.netRatioOfPar)}
                </text>
              </motion.g>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

interface Props {
  row: LedgerRow;
  holders: Record<CompanyKey, HolderCount>;
}

export function HolderWays({ row, holders }: Props) {
  const ids = useId();
  const mark = row.issuer?.markDiscountNowPct ?? null;
  const [held, setHeld] = useState("10");
  const [restAt, setRestAt] = useState<number | null>(null);
  const rest = restAt ?? (mark !== null ? Math.round((1 - mark / 100) * 200) / 200 : 0.85);
  const shareEq = /^\d+(\.\d+)?$/.test(held.trim()) ? Number(held) : NaN;

  const result = useMemo(() => {
    const input = holderInput(row, shareEq, rest);
    if (!input) return null;
    try {
      return holderChoices(input);
    } catch {
      return null;
    }
  }, [row, shareEq, rest]);

  const counts = (Object.keys(holders) as CompanyKey[]).map((c) => holders[c]);
  const wait = (c: HolderChoice) =>
    c.key === "sellNow" ? "today" : c.waitDays === null ? "when a buyer takes it" : `${c.waitDays} days, on the issuer's estimate`;

  return (
    <div className={styles.ways}>
      <div className={styles.head}>
        <h3 className="display">If you already hold the token</h3>
        <p>
          A holder has three ways out, and they pay very different amounts. The middle one did not exist until there was
          somewhere to leave an order.
        </p>
      </div>

      <div className={styles.controls}>
        <div className={ui.field}>
          <label htmlFor={`${ids}-held`}>You hold, in {row.pair.locked.name} share-equivalents</label>
          <input
            id={`${ids}-held`}
            className={`${ui.input} mono`}
            inputMode="decimal"
            autoComplete="off"
            value={held}
            onChange={(e) => setHeld(e.target.value)}
            aria-invalid={!(shareEq > 0)}
          />
        </div>
        <div className={styles.rest}>
          <label className="label" htmlFor={`${ids}-rest`}>
            Rest the order at <output className={`mono ${carry.sizeValue}`}>{fmtRatio(rest)}</output> of par
          </label>
          <input
            id={`${ids}-rest`}
            className={carry.range}
            type="range"
            min={0.6}
            max={0.99}
            step={0.005}
            value={rest}
            onChange={(e) => setRestAt(Number(e.target.value))}
            aria-valuetext={`${fmtRatio(rest)} of par`}
          />
          <p className={carry.scale} aria-hidden="true">
            <span className="mono">0.600</span>
            <span>
              {mark !== null ? `the issuer's mark today is ${fmtRatio(1 - mark / 100)}` : "the price asked, as a fraction of par"}
            </span>
            <span className="mono">0.990</span>
          </p>
        </div>
      </div>

      {result ? (
        <>
          <Drops choices={result.choices} ticker={row.pair.ticker} />
          <div className={styles.cards}>
            {result.choices.map((c) => (
              <article key={c.key} className={styles.card}>
                <h4>{c.key === "restOrder" ? `Rest an order at ${fmtRatio(rest)}` : SHORT[c.key]}</h4>
                <p className={`display ${styles.keep}`}>
                  {fmtUsd(c.netUsd, c.netUsd >= 1000 ? 0 : 2)}
                  <span>
                    {c.key === "sellNow" ? (
                      "kept"
                    ) : (
                      <>
                        <span className="mono">
                          {c.vsSellNowUsd >= 0 ? "+" : "\u2212"}
                          {fmtUsd(Math.abs(c.vsSellNowUsd), Math.abs(c.vsSellNowUsd) >= 1000 ? 0 : 2)}
                        </span>{" "}
                        against selling now
                      </>
                    )}
                  </span>
                </p>
                <dl>
                  <Leader label={`Kept, ${row.pair.ticker} per share-equivalent`}>
                    <span className="mono">{fmtRatio(c.netRatioOfPar)}</span>
                  </Leader>
                  <Leader label="Given up against par">
                    <span className="mono">{fmtPct(c.costOfParPct)}</span>
                  </Leader>
                  <Leader label="Paid">
                    <span>{wait(c)}</span>
                  </Leader>
                </dl>
                <details className={carry.assume}>
                  <summary>What this depends on</summary>
                  <ul>
                    {c.conditions.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </details>
              </article>
            ))}
          </div>
          <p className={styles.after}>
            Dollar figures use {row.pair.ticker} at <span className="mono">{fmtUsd(result.input.publicUsdPerShare, 2)}</span> and assume it is
            unchanged. The order is the only one of the three that needs someone else: it pays nothing until a buyer takes it.{" "}
            <Link href="/desk" className={ui.link}>
              Leave one on the order desk
            </Link>
          </p>
        </>
      ) : (
        <p className={ui.notice} role="status">
          <span>
            <strong>{shareEq > 0 ? "No quote in the last reading." : "Enter how many share-equivalents you hold."}</strong>{" "}
            {shareEq > 0 ? "The three ways out need a price to start from. They return with the next reading that has one." : "A number such as 10 or 2.5."}
          </span>
        </p>
      )}

      <div className={styles.who}>
        <h4 className="label">How many wallets this concerns</h4>
        <ul>
          {counts.map((h) => {
            const share = (h.over100 / h.withBalance) * 100;
            return (
              <li key={h.name}>
                <p>
                  <Fig source={h.source} note="Counted by us from every token account of the mint, at the share price in the saved reading.">
                    <span className="mono">{fmtInt(h.over100)}</span>
                  </Fig>{" "}
                  of <span className="mono">{fmtInt(h.withBalance)}</span> wallets with a balance hold $100 or more of {h.name};{" "}
                  <span className="mono">{fmtInt(h.over1000)}</span> hold $1,000 or more.
                </p>
                <div className={styles.share} role="img" aria-label={`${fmtNum(share, 1)}% of wallets with a balance`}>
                  <span style={{ width: `${Math.max(0.4, share)}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
        <p className={ui.fine}>
          {counts[0] ? `Counted on ${fmtDate(counts[0].source.fetchedAt)}. ` : ""}The count cannot be read again on every visit, so
          it stays as of that day.
        </p>
      </div>
    </div>
  );
}
