"use client";

import { useId, useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { scaleLinear } from "d3-scale";
import { outcomes } from "@underpar/core/math";
import type { CompanyKey, FundingHistory, HedgeTable, HedgeVenue, Live, Outcome, OutcomeKey, OutcomeSet } from "@underpar/core/types";
import { useLedger } from "@/components/LedgerProvider";
import { Fig } from "@/components/ui/Fig";
import { Leader } from "@/components/ui/Leader";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { Segmented } from "@/components/ui/Segmented";
import { SourceLine } from "@/components/ui/SourceLine";
import { stepPath, useBox } from "@/components/chart/util";
import { carryInput, daysTo, SIZE_STOPS, sizeAt, stopFor } from "@/lib/carry";
import { fmtCompactUsd, fmtDate, fmtPct, fmtPts, fmtRatio, fmtUsd } from "@/lib/format";
import { springLayout } from "@/lib/motion";
import { planSteps } from "@/lib/series";
import { useLive } from "@/lib/useLive";
import { useSweep } from "@/lib/useSweep";
import ui from "@/components/ui/ui.module.css";
import { CarryRecord, type HedgedRecord } from "./CarryRecord";
import { HolderWays, type HolderCount } from "./HolderWays";
import styles from "./Carry.module.css";

const ORDER: OutcomeKey[] = ["par", "spacexPath", "noConvergence"];
const LINE: Record<OutcomeKey, string> = {
  par: styles.linePar!,
  spacexPath: styles.linePeer!,
  noConvergence: styles.lineFlat!,
};
const SHORT: Record<OutcomeKey, string> = {
  par: "Converts on plan",
  spacexPath: "Ends where SpaceX is",
  noConvergence: "Gap does not close",
};

function endValue(set: OutcomeSet, o: Outcome): number {
  return set.input.entryRatioOfPar * (1 + o.netPts / 100);
}

interface FanProps {
  set: OutcomeSet;
  shown: Outcome[];
  nowMs: number;
  endDate: string;
  plan: { t: number; net: number }[];
  costPct: number;
  label: string;
}

function Fan({ set, shown, nowMs, endDate, plan, costPct, label }: FanProps) {
  const reduced = useReducedMotion();
  const clip = useId();
  const [ref, box] = useBox<HTMLDivElement>({ w: 1100, h: 430 });
  const narrow = box.w < 640;
  const m = { l: narrow ? 38 : 52, r: narrow ? 66 : 268, t: 30, b: 40 };
  const endT = Date.parse(`${endDate}T00:00:00Z`);
  const xa = m.l + 10;
  const xb = box.w - m.r;
  const x = scaleLinear().domain([nowMs, endT]).range([xa, xb]);
  const ends = shown.map((o) => ({ o, v: endValue(set, o) }));
  const entry = set.input.entryRatioOfPar;
  const low = Math.min(entry, ...ends.map((e) => e.v));
  const floor = Math.min(0.5, Math.floor(low * 10) / 10);
  const y = scaleLinear().domain([floor, 1]).range([box.h - m.b, m.t]);
  const move = reduced ? { duration: 0 } : springLayout;

  const top = Math.max(...ends.map((e) => e.v));
  const bottom = Math.min(...ends.map((e) => e.v));
  let hatch = "";
  for (let hx = Math.ceil((xa + 6) / 7) * 7; hx < xb; hx += 7) {
    const t = (hx - xa) / (xb - xa);
    const y1 = y(entry + (top - entry) * t);
    const y2 = y(entry + (bottom - entry) * t);
    hatch += `M${hx.toFixed(1)},${y1.toFixed(1)}V${y2.toFixed(1)}`;
  }

  const steps = plan.filter((s) => s.t <= endT);
  const stairs: { x: number; y: number }[] = [];
  let inForce = steps.filter((s) => s.t <= nowMs).pop() ?? steps[0];
  if (inForce) stairs.push({ x: xa, y: y(inForce.net) });
  for (const s of steps) {
    if (s.t <= nowMs) continue;
    stairs.push({ x: x(s.t), y: y(s.net) });
    inForce = s;
  }
  if (inForce) stairs.push({ x: xb, y: y(inForce.net) });

  const grid = [0.9, 0.8, 0.7, 0.6].filter((v) => v > floor + 0.02);

  return (
    <div className={styles.fan} ref={ref}>
      <svg width="100%" height="100%" viewBox={`0 0 ${box.w} ${box.h}`} role="img" aria-label={label}>
        <defs>
          <clipPath id={clip}>
            <motion.rect
              x="0"
              y="0"
              height={box.h}
              suppressHydrationWarning
              initial={reduced ? false : { width: xa }}
              whileInView={{ width: box.w }}
              viewport={{ once: true, margin: "0px 0px -20% 0px" }}
              transition={reduced ? { duration: 0 } : { duration: 1.5, ease: [0.22, 0.9, 0.3, 1] }}
            />
          </clipPath>
        </defs>

        {grid.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={xb} y1={y(v)} y2={y(v)} className={styles.grid} />
            <text x={m.l - 8} y={y(v) + 4} textAnchor="end" className={styles.axis}>
              {v.toFixed(2)}
            </text>
          </g>
        ))}
        <line x1="0" x2={box.w} y1={y(1)} y2={y(1)} className={styles.par} />
        <text x="0" y={y(1) - 9} className={styles.axisStrong}>
          1.00 par
        </text>
        {stairs.length > 1 ? (
          <g transform={`translate(${xa}, ${y(1) + 22})`}>
            <path d="M0,0h10v-6h10v-6h10" className={styles.plan} />
            <text x="38" y="-1" className={styles.planText}>
              {narrow ? `Issuer's plan, net of ${costPct}%` : `The issuer's plan, net of its ${costPct}% cost of converting`}
            </text>
          </g>
        ) : null}
        <line x1={m.l} x2={xb} y1={box.h - m.b} y2={box.h - m.b} className={styles.base} />
        <text x={xa} y={box.h - 12} className={styles.nowText}>
          Today, {fmtDate(nowMs)}
        </text>
        <text x={xb} y={box.h - 12} textAnchor="end" className={styles.axisStrong}>
          {narrow ? fmtDate(endDate) : `The issuer's plan ends, ${fmtDate(endDate)}`}
        </text>

        <g clipPath={`url(#${clip})`}>
          {stairs.length > 1 ? <path d={stepPath(stairs)} className={styles.plan} /> : null}

          <motion.path className={styles.hatch} initial={false} animate={{ d: hatch }} transition={move} />
          {ends.map(({ o, v }) => (
            <motion.path
              key={o.key}
              className={LINE[o.key]}
              initial={false}
              animate={{ d: `M${xa.toFixed(1)},${y(entry).toFixed(1)}L${xb.toFixed(1)},${y(v).toFixed(1)}` }}
              transition={move}
            />
          ))}
          {ends.map(({ o, v }) => (
            <motion.g key={o.key} initial={false} animate={{ y: y(v) }} transition={move}>
              <rect x={xb - 4} y={-4} width="8" height="8" className={o.key === "par" ? styles.endPar : styles.endLock} />
              <text x={xb + 14} y={narrow ? 4 : -3} className={styles.endValue}>
                {fmtRatio(v)}
              </text>
              {narrow ? null : (
                <>
                  <text x={xb + 72} y={-3} className={styles.endPts}>
                    {fmtPts(o.netPts)}
                  </text>
                  <text x={xb + 14} y={14} className={styles.endLabel}>
                    {SHORT[o.key]}
                  </text>
                </>
              )}
            </motion.g>
          ))}
        </g>

        <motion.g initial={false} animate={{ y: y(entry) }} transition={move}>
          <circle cx={xa} r="5.5" className={styles.nowDot} />
          <text x={xa + 12} y={22} className={styles.nowText}>
            You buy at {fmtRatio(entry)}
          </text>
        </motion.g>
      </svg>
    </div>
  );
}

interface StripProps {
  sweep: (OutcomeSet | null)[] | null;
  hedged: boolean;
  keys: OutcomeKey[];
  stop: number;
  quoted: number[];
}

/** Net result across every size on the slider, from the worker. Shares the slider's geometry. */
function Strip({ sweep, hedged, keys, stop, quoted }: StripProps) {
  const [ref, box] = useBox<HTMLDivElement>({ w: 420, h: 84 });
  const inset = 10;
  const x = (s: number) => inset + (s / SIZE_STOPS) * (box.w - inset * 2);
  const rows = useMemo(() => {
    if (!sweep) return null;
    const out: { key: OutcomeKey; pts: number[] }[] = keys.map((key) => ({ key, pts: [] }));
    for (let s = 0; s <= SIZE_STOPS; s++) {
      const set = sweep[s * 4 + (hedged ? 2 : 0)];
      for (const row of out) {
        const o = set?.outcomes.find((k) => k.key === row.key);
        row.pts.push(o ? o.netPts : NaN);
      }
    }
    return out;
  }, [sweep, hedged, keys]);

  const all = rows ? rows.flatMap((r) => r.pts).filter(Number.isFinite) : [0, 40];
  const lo = Math.min(0, ...all);
  const hi = Math.max(1, ...all);
  const y = scaleLinear().domain([lo, hi]).range([box.h - 8, 8]);

  return (
    <div className={styles.strip} ref={ref} aria-hidden="true">
      <svg width="100%" height="100%" viewBox={`0 0 ${box.w} ${box.h}`}>
        <line x1="0" x2={box.w} y1={y(0)} y2={y(0)} className={styles.stripZero} />
        {quoted.map((s) => (
          <line key={s} x1={x(s)} x2={x(s)} y1={box.h - 6} y2={box.h} className={styles.stripTick} />
        ))}
        {rows?.map((r) => (
          <path
            key={r.key}
            className={LINE[r.key]}
            d={r.pts.map((v, s) => `${s === 0 ? "M" : "L"}${x(s).toFixed(1)},${y(v).toFixed(1)}`).join("")}
          />
        ))}
        <line x1={x(stop)} x2={x(stop)} y1="0" y2={box.h} className={styles.stripNow} />
      </svg>
    </div>
  );
}

function Venues({ table }: { table: HedgeTable }) {
  const [all, setAll] = useState(false);
  const sorted = useMemo(
    () =>
      [...table.venues].sort(
        (a, b) => Number(b.isSolana) - Number(a.isSolana) || (b.openInterestUsd ?? 0) - (a.openInterestUsd ?? 0),
      ),
    [table.venues],
  );
  const solana = sorted.filter((v) => v.isSolana).length;
  const rows = all ? sorted : sorted.slice(0, Math.max(solana + 4, 7));
  const maxOi = Math.max(1, ...sorted.map((v) => v.openInterestUsd ?? 0));
  const num = (v: number | null, f: (n: number) => string) => (v === null ? <span className={styles.none}>not given</span> : f(v));

  return (
    <div className={styles.venues}>
      <div className={styles.tableWrap}>
        <table>
          <caption className="visually-hidden">Perpetual markets for the public share, Solana venues first</caption>
          <thead>
            <tr>
              <th scope="col">Venue</th>
              <th scope="col">Price</th>
              <th scope="col">Against index</th>
              <th scope="col">Funding, per interval</th>
              <th scope="col" className={styles.oiHead}>
                Open interest
              </th>
              <th scope="col">Traded in 24 h</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((v: HedgeVenue) => (
              <tr key={`${v.exchangeId}:${v.symbol}`} className={v.isSolana ? styles.onSolana : undefined}>
                <th scope="row">
                  {v.market.replace(/ \(Futures\)$/, "")}
                  {v.isSolana ? <span className={styles.chainTag}>on Solana</span> : null}
                </th>
                <td className="mono">{num(v.priceUsd, (n) => fmtUsd(n, 2))}</td>
                <td className="mono">{num(v.basisPct, (n) => fmtPct(n, 2))}</td>
                <td className="mono">{num(v.fundingRatePct, (n) => fmtPct(n, 4))}</td>
                <td className={styles.oi}>
                  <span className={styles.oiBar} style={{ width: `${Math.max(0.6, ((v.openInterestUsd ?? 0) / maxOi) * 100)}%` }} />
                  <span className="mono">{num(v.openInterestUsd, fmtCompactUsd)}</span>
                </td>
                <td className="mono">{num(v.volume24hUsd, fmtCompactUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > rows.length || all ? (
        <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`} onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? "Show fewer venues" : `Show all ${sorted.length} venues`}
        </button>
      ) : null}
    </div>
  );
}

interface Props {
  hedge: Live<Record<CompanyKey, HedgeTable>>;
  records: Record<CompanyKey, HedgedRecord>;
  holders: Record<CompanyKey, HolderCount>;
  /** how long the server keeps the venue list before reading it again, in words */
  venueWindow: string;
}

export function Carry({ hedge: initial, records, holders, venueWindow }: Props) {
  const ledger = useLedger();
  const hedge = useLive("/api/hedge", initial, 3_600_000);
  const [company, setCompany] = useState<CompanyKey>("anthropic");
  const [stop, setStop] = useState(stopFor(1000));
  const [hedged, setHedged] = useState(false);

  const rows = ledger.value.data.rows;
  const row = rows.find((r) => r.company === company) ?? rows[0]!;
  const nowMs = Date.parse(ledger.value.asOf);
  const size = sizeAt(stop);
  const table = hedge.value.data[company];
  const funding = table?.fundingHistory ?? null;
  const deadlineDays = daysTo(row.pair.conversion.conversionDeadline, nowMs);

  const set = useMemo(() => {
    const input = carryInput(ledger.value.data, hedge.value.data, company, size, hedged);
    if (!input) return null;
    try {
      return outcomes(input, hedge.value.data[company]?.fundingByVenue ?? []);
    } catch {
      return null;
    }
  }, [ledger.value.data, hedge.value.data, company, size, hedged]);

  const sweepInputs = useMemo(() => {
    const list = [];
    for (let s = 0; s <= SIZE_STOPS; s++) {
      for (const h of [false, true]) {
        for (const days of [undefined, deadlineDays ?? undefined]) {
          const input = carryInput(ledger.value.data, hedge.value.data, company, sizeAt(s), h, days);
          if (!input) return null;
          list.push(input);
        }
      }
    }
    return list;
  }, [ledger.value.data, hedge.value.data, company, deadlineDays]);
  const sweep = useSweep(sweepInputs);

  const keys = useMemo(() => ORDER.filter((k) => company !== "spacex" || k !== "spacexPath"), [company]);
  const quoted = useMemo(
    () =>
      row.ladder
        .filter((p) => p.direction === "buy" && p.usdValue !== null && p.usdValue >= 100)
        .map((p) => Math.min(SIZE_STOPS, Math.max(0, stopFor(p.usdValue as number)))),
    [row.ladder],
  );

  if (!set) {
    return (
      <p className={ui.notice} role="status">
        <span>
          <strong>No buy quote in the last reading.</strong> The three outcomes need a price to start from. They return with the
          next reading that has one.
        </span>
      </p>
    );
  }

  const shown = keys.map((k) => set.outcomes.find((o) => o.key === k)!).filter(Boolean);
  const planOutcome = set.outcomes.find((o) => o.key === "par");
  const names = Object.fromEntries(rows.map((r) => [r.company, r.pair.companyName])) as Record<CompanyKey, string>;
  const fundingOf = Object.fromEntries(rows.map((r) => [r.company, hedge.value.data[r.company]?.fundingByVenue ?? []])) as Record<CompanyKey, FundingHistory[]>;
  const slipped = sweep?.[stop * 4 + (hedged ? 2 : 0) + 1] ?? null;
  const plan = planSteps(row.issuer);
  const cost = row.pair.conversion.conversionCostPct ?? 0;
  const label = `Three ways a purchase of ${row.pair.locked.name} at ${fmtRatio(set.input.entryRatioOfPar)} of par can end by ${fmtDate(
    row.pair.finalUnlockDate,
  )}: ${shown.map((o) => `${o.label}, ${fmtRatio(endValue(set, o))}, ${fmtPts(o.netPts)}`).join("; ")}.`;

  return (
    <div className={styles.carry}>
      <div className={styles.controls}>
        <div className={styles.control}>
          <span className="label" id="carry-company">
            Token
          </span>
          <Segmented
            label="Token"
            value={company}
            onChange={setCompany}
            options={rows.map((r) => ({ value: r.company, label: r.pair.companyName }))}
          />
        </div>

        <div className={`${styles.control} ${styles.size}`}>
          <label className="label" htmlFor="carry-size">
            Put in <output className={`mono ${styles.sizeValue}`}>{fmtUsd(size, 0)}</output>
          </label>
          <Strip sweep={sweep} hedged={hedged} keys={keys} stop={stop} quoted={quoted} />
          <input
            id="carry-size"
            className={styles.range}
            type="range"
            min={0}
            max={SIZE_STOPS}
            step={1}
            value={stop}
            onChange={(e) => setStop(Number(e.target.value))}
            aria-valuetext={`${fmtUsd(size, 0)}`}
          />
          <p className={styles.scale} aria-hidden="true">
            <span className="mono">$100</span>
            <span>net result by size; ticks are sizes with a quote</span>
            <span className="mono">$10,000</span>
          </p>
        </div>

        <div className={styles.control}>
          <span className="label">Hold it as</span>
          <Segmented
            label="Hedge"
            value={hedged ? "hedged" : "plain"}
            onChange={(v) => setHedged(v === "hedged")}
            options={[
              { value: "plain", label: "The token alone" },
              { value: "hedged", label: "Token and a short" },
            ]}
          />
          <p className={styles.fundingNote}>
            {funding ? (
              <>
                A short on {funding.venue} {funding.annualisedPct < 0 ? "paid" : "earned"}{" "}
                <Fig source={funding.source} note={`Mean of ${funding.hours} hourly rates, scaled to a year by us.`}>
                  <span className="mono">{fmtPct(Math.abs(funding.annualisedPct))}</span>
                </Fig>{" "}
                a year over the last {Math.round(funding.hours / 24)} days. That rate is used here and it moves.
              </>
            ) : (
              "No funding history was read, so the short is costed at zero."
            )}
          </p>
        </div>
      </div>

      <figure className={styles.figure}>
        <Fan
          set={set}
          shown={shown}
          nowMs={nowMs}
          endDate={row.pair.finalUnlockDate}
          plan={plan}
          costPct={cost}
          label={label}
        />
        <figcaption className={styles.caption}>
          Each line joins the price paid today to one ending, measured in {row.pair.ticker} shares per share-equivalent with every
          cost taken off. The lines are straight because only the two ends are known. The hatched span is the distance between the
          best and the worst of the {shown.length}.
        </figcaption>
      </figure>

      <div className={styles.outcomes}>
        {shown.map((o) => (
          <article key={o.key} className={styles.outcome}>
            <h3>
              <svg width="34" height="10" viewBox="0 0 34 10" aria-hidden="true">
                <path d="M0,5H34" className={LINE[o.key]} />
              </svg>
              {o.label}
            </h3>
            <p className={`display ${styles.net}`}>
              <span>
                {o.netPts === 0 ? null : <span className={styles.sign}>{o.netPts > 0 ? "+" : "\u2212"}</span>}
                {fmtPts(Math.abs(o.netPts)).replace("+", "")}
              </span>
              <span className={styles.netUsd}>
                <span className="mono">{fmtUsd(o.netUsd, Math.abs(o.netUsd) >= 100 ? 0 : 2)}</span> on {fmtUsd(size, 0)}
              </span>
            </p>
            <dl>
              <Leader label="Ends at, before exit costs">
                <span className="mono">{fmtRatio(o.exitRatioOfPar)}</span>
              </Leader>
              <Leader label="Gain in shares">
                <span className="mono">{fmtPts(o.grossPts)}</span>
              </Leader>
              <Leader label={`Exit cost, ${fmtPct(o.exitCostPct, 2)}`}>
                <span className="mono">{fmtPts(-o.exitFeePts)}</span>
              </Leader>
              {hedged ? (
                <Leader label={`Funding on the short, ${set.input.days} days`}>
                  <span className="mono">{fmtPts(o.fundingPts)}</span>
                </Leader>
              ) : null}
              <Leader label="Net" strong>
                <span className="mono">{fmtPts(o.netPts)}</span>
              </Leader>
              <Leader label="Scaled to a year, simple">
                <span className="mono">{fmtPct(o.netAnnualPct)}</span>
              </Leader>
              {hedged && deadlineDays !== null && deadlineDays > set.input.days ? (
                <Leader label={`If it takes until ${fmtDate(row.pair.conversion.conversionDeadline!)}`}>
                  <span className="mono">
                    {(() => {
                      const late = slipped?.outcomes.find((k) => k.key === o.key);
                      return late ? fmtPts(late.netPts) : <span className={ui.skeleton}>+00.0 pts</span>;
                    })()}
                  </span>
                </Leader>
              ) : null}
            </dl>
            <details className={styles.assume}>
              <summary>What this assumes</summary>
              <ul>
                {o.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </details>
          </article>
        ))}
      </div>
      <SourceLine
        sources={[...row.sources.filter((s) => s.attribution === "jupiter" || s.attribution === "issuer"), ...(funding ? [funding.source] : [])]}
        own="Points, dollars and yearly rates are our arithmetic on the quotes above. Between two sizes with a quote, the entry price is joined in a straight line by us."
      />

      <CarryRecord
        records={records}
        funding={fundingOf}
        names={names}
        company={company}
        costs={set.hedgeCosts}
        unhedgedPts={planOutcome ? planOutcome.grossPts - planOutcome.exitFeePts : 0}
        days={set.input.days}
        sizeUsd={size}
      />

      <HolderWays key={company} row={row} holders={holders} />

      {table ? (
        <div className={styles.hedge}>
          <div className={styles.hedgeHead}>
            <div>
              <h3 className="display">Where the short can be put on</h3>
              <p>
                <span className="mono">{table.venueCount}</span> venues list a perpetual on {row.pair.companyName}, with{" "}
                <span className="mono">{fmtCompactUsd(table.totalOpenInterestUsd)}</span> open between them.{" "}
                <span className="mono">{fmtCompactUsd(table.solanaOpenInterestUsd)}</span> of that is on Solana.
              </p>
            </div>
            <div className={styles.hedgeRead}>
              <LiveBadge status={hedge.status} asOf={hedge.value.asOf} what="Venues read" />
              <p>Read again at most {venueWindow}.</p>
            </div>
          </div>
          <Venues table={table} />
          <SourceLine sources={table.sources} own="Sorting and the totals are ours." />
        </div>
      ) : null}
    </div>
  );
}
