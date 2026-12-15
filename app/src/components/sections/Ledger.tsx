"use client";

import { motion, useReducedMotion } from "framer-motion";
import { scaleLinear } from "d3-scale";
import type { CompanyKey, IssuerPlan, LadderDirection, LadderPoint, LadderSize, LedgerRow, PlanTrackPoint } from "@underpar/core/types";
import { useLedger } from "@/components/LedgerProvider";
import { Addr } from "@/components/ui/Addr";
import { Count } from "@/components/ui/Count";
import { Fig } from "@/components/ui/Fig";
import { Leader } from "@/components/ui/Leader";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { SourceLine } from "@/components/ui/SourceLine";
import { useBox } from "@/components/chart/util";
import { fmtCompactUsd, fmtDate, fmtDayMonth, fmtInt, fmtPct, fmtRatio, plainDates } from "@/lib/format";
import { every } from "@/lib/windows";
import { springDrop } from "@/lib/motion";
import ui from "@/components/ui/ui.module.css";
import styles from "./Ledger.module.css";

const SIZE_LABEL: Record<LadderSize, string> = {
  oneShareEq: "1 share-equivalent",
  usd100: "$100",
  usd1000: "$1,000",
  usd10000: "$10,000",
};
const SIZES: LadderSize[] = ["oneShareEq", "usd100", "usd1000", "usd10000"];
const PLUMB_SIZES: LadderSize[] = ["oneShareEq", "usd1000", "usd10000"];

function quote(row: LedgerRow, size: LadderSize, direction: LadderDirection): LadderPoint | undefined {
  return row.ladder.find((p) => p.size === size && p.direction === direction);
}

function Missing({ what = "no quote" }: { what?: string }) {
  return (
    <span className={ui.skeleton} title="This figure was not in the last reading">
      {what}
    </span>
  );
}

function DepthPlumb({ row }: { row: LedgerRow }) {
  const reduced = useReducedMotion();
  const [ref, box] = useBox<HTMLDivElement>({ w: 400, h: 190 });
  const quotes = PLUMB_SIZES.map((size) => ({ size, q: quote(row, size, "sell") }));
  const low = Math.min(row.gapNow.ratioOfPar, ...quotes.map((x) => x.q?.ratioOfPar ?? 1));
  const floor = Math.min(0.5, Math.floor(low * 10) / 10);
  const top = 30;
  const y = scaleLinear().domain([floor, 1]).range([box.h - 44, top]);
  const colW = box.w / quotes.length;

  return (
    <div className={styles.plumbBox} ref={ref}>
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${box.w} ${box.h}`}
        role="img"
        aria-label={`Price a sale of ${row.pair.locked.name} gets at three sizes, hanging under par: ${quotes
          .map((x) => `${SIZE_LABEL[x.size]} ${x.q ? fmtRatio(x.q.ratioOfPar) : "no quote"}`)
          .join(", ")}.`}
      >
        <line x1="0" x2={box.w} y1={top} y2={top} className={styles.par} />
        <text x={box.w} y={top - 8} textAnchor="end" className={styles.axisStrong}>
          1.00 par
        </text>
        {[0.9, 0.8, 0.7, 0.6].filter((v) => v > floor).map((v) => (
          <line key={v} x1="0" x2={box.w} y1={y(v)} y2={y(v)} className={styles.grid} />
        ))}
        {quotes.map(({ size, q }, i) => {
          const cx = colW * i + Math.min(56, colW / 2);
          const w = 7 + i * 4;
          if (!q) {
            return (
              <g key={size}>
                <line x1={cx} x2={cx} y1={top} y2={box.h - 44} className={styles.plumbMissing} />
                <text x={cx} y={box.h - 26} textAnchor="middle" className={styles.axis}>
                  no quote
                </text>
                <text x={cx} y={box.h - 8} textAnchor="middle" className={styles.axisStrong}>
                  {SIZE_LABEL[size]}
                </text>
              </g>
            );
          }
          const yy = y(q.ratioOfPar);
          return (
            <g key={size}>
              <motion.line
                x1={cx}
                x2={cx}
                y1={top}
                className={styles.plumbLine}
                initial={{ y2: top }}
                whileInView={{ y2: yy }}
                viewport={{ once: true, margin: "0px 0px -15% 0px" }}
                transition={reduced ? { duration: 0 } : { ...springDrop, delay: i * 0.14 }}
              />
              <motion.g
                initial={{ y: top }}
                whileInView={{ y: yy }}
                viewport={{ once: true, margin: "0px 0px -15% 0px" }}
                transition={reduced ? { duration: 0 } : { ...springDrop, delay: i * 0.14 }}
              >
                <path d={`M${cx - w / 2},0h${w}l${w * 0.35},${w * 1.1}h${-w * 1.7}z`} className={styles.weight} />
                <text x={cx + w + 6} y={w * 0.9} className={styles.plumbValue}>
                  {fmtRatio(q.ratioOfPar)}
                </text>
              </motion.g>
              <text x={cx} y={box.h - 8} textAnchor="middle" className={styles.axisStrong}>
                {SIZE_LABEL[size]}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function UnlockBar({ row, nowMs }: { row: LedgerRow; nowMs: number }) {
  const reduced = useReducedMotion();
  const [ref, box] = useBox<HTMLDivElement>({ w: 340, h: 190 });
  const start = Date.parse(`${row.pair.listingDate}T00:00:00Z`);
  const zero = Date.parse(`${row.pair.finalUnlockDate}T00:00:00Z`);
  const deadline = row.pair.conversion.conversionDeadline ? Date.parse(`${row.pair.conversion.conversionDeadline}T00:00:00Z`) : zero;
  const end = Math.max(zero, deadline);
  const x = scaleLinear().domain([start, end]).range([2, box.w - 2]);
  const base = box.h - 44;
  const maxPct = Math.max(1, ...row.pair.unlocks.map((u) => u.backingPct ?? 0));
  const h = scaleLinear().domain([0, maxPct]).range([0, base - 62]);
  const nowX = x(Math.min(Math.max(nowMs, start), end));

  return (
    <div className={styles.unlockBox} ref={ref}>
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${box.w} ${box.h}`}
        role="img"
        aria-label={`Backing unlocks for ${row.pair.companyName}: ${row.pair.unlocks
          .map((u) => `${u.backingPct ?? "part"}% ${u.status} ${fmtDate(u.date)}`)
          .join(", ")}. The plan reaches 0% on ${fmtDate(row.pair.finalUnlockDate)}.`}
      >
        <line x1="0" x2={box.w} y1={base} y2={base} className={styles.base} />
        {row.pair.unlocks.map((u, i) => {
          const ux = x(Date.parse(`${u.date}T00:00:00Z`));
          const uh = h(u.backingPct ?? maxPct / 2);
          const onLine = Math.abs(ux - x(zero)) < 18;
          const roomRight = x(zero) < box.w - 44;
          return (
            <g key={u.date}>
              <motion.rect
                x={ux - 5}
                width="10"
                className={u.status === "reported" ? styles.unlockDone : styles.unlockDue}
                initial={{ y: base, height: 0 }}
                whileInView={{ y: base - uh, height: uh }}
                viewport={{ once: true, margin: "0px 0px -15% 0px" }}
                transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 160, damping: 22, delay: 0.1 + i * 0.07 }}
              />
              <text x={onLine ? ux + (roomRight ? 9 : -9) : ux} y={base - uh - 6} textAnchor={onLine ? (roomRight ? "start" : "end") : "middle"} className={styles.axis}>
                {u.backingPct === null ? "" : `${u.backingPct}%`}
              </text>
            </g>
          );
        })}
        <line x1={x(zero)} x2={x(zero)} y1={4} y2={base + 6} className={styles.zeroLine} />
        <text x={x(zero) - 6} y={13} textAnchor="end" className={styles.axisStrong}>
          Plan at 0%, {fmtDayMonth(row.pair.finalUnlockDate)}
        </text>
        <motion.g initial={false} animate={{ x: nowX }} transition={{ type: "spring", stiffness: 120, damping: 20 }}>
          <line y1={base - 14} y2={base + 6} className={styles.nowLine} />
          <circle cy={base} r="4.5" className={styles.nowDot} />
        </motion.g>
        <text x={Math.max(nowX, 22)} y={base + 22} textAnchor="middle" className={styles.nowText}>
          Today
        </text>
        <text x="0" y={box.h - 4} className={styles.axis}>
          {fmtDayMonth(row.pair.listingDate)}
        </text>
        <text x={box.w} y={box.h - 4} textAnchor="end" className={styles.axis}>
          {deadline > zero ? `deadline ${fmtDate(deadline)}${row.pair.conversion.deadlineIsEstimate ? " (est.)" : ""}` : fmtDate(zero)}
        </text>
      </svg>
    </div>
  );
}

const POWERS: { key: keyof LedgerRow["issuerPowers"]; label: string }[] = [
  { key: "canPause", label: "Pause every transfer" },
  { key: "canFreeze", label: "Freeze any account" },
  { key: "canSeize", label: "Move tokens out of any account" },
  { key: "canChangeFee", label: "Change the transfer fee" },
  { key: "canChangeMultiplier", label: "Change the multiplier" },
  { key: "canMint", label: "Mint more" },
];

export type PlanTrack = Pick<IssuerPlan, "track" | "trackSummary" | "inForceSince" | "stepSpacingDays" | "sources">;

/** One tick per daily close of the pool, hanging from the plan line: down is further under par than the plan, up is closer to par. */
function TrackTicks({ points, company }: { points: PlanTrackPoint[]; company: string }) {
  const reduced = useReducedMotion();
  const [ref, box] = useBox<HTMLDivElement>({ w: 230, h: 92 });
  const days = points.filter((p) => p.marketMinusPlanPts !== null);
  const reach = Math.max(2, ...days.map((p) => Math.abs(p.marketMinusPlanPts as number)));
  const mid = box.h / 2 - 4;
  const y = scaleLinear().domain([-reach, reach]).range([mid - 30, mid + 30]);
  const left = 34;
  const step = Math.min(14, (box.w - left - 8) / Math.max(1, days.length));
  const first = days[0];
  const last = days[days.length - 1];
  return (
    <div className={styles.trackBox} ref={ref}>
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${box.w} ${box.h}`}
        role="img"
        aria-label={`Daily closes of the ${company} conversion pool against the issuer's plan, in points: ${days
          .map((p) => `${fmtDayMonth(p.date)} ${(p.marketMinusPlanPts as number).toFixed(1)}`)
          .join(", ")}.`}
      >
        <line x1="0" x2={box.w} y1={mid} y2={mid} className={styles.base} />
        <text x="0" y={mid - 6} className={styles.axisStrong}>
          plan
        </text>
        {days.map((p, i) => {
          const x = left + i * step + step / 2;
          return (
            <motion.line
              key={p.date}
              x1={x}
              x2={x}
              y1={mid}
              className={styles.trackTick}
              suppressHydrationWarning
              initial={reduced ? false : { y2: mid }}
              whileInView={{ y2: y(p.marketMinusPlanPts as number) }}
              viewport={{ once: true, margin: "0px 0px -12% 0px" }}
              transition={reduced ? { duration: 0 } : { ...springDrop, delay: i * 0.035 }}
            />
          );
        })}
        {first && last ? (
          <>
            <text x={left} y={box.h - 2} className={styles.axis}>
              {fmtDayMonth(first.date)}
            </text>
            <text x={left + days.length * step} y={box.h - 2} textAnchor="end" className={styles.axis}>
              {days.length * step > 120 ? fmtDayMonth(last.date) : ""}
            </text>
          </>
        ) : null}
      </svg>
    </div>
  );
}

function PlanBand({ row, track }: { row: LedgerRow; track: PlanTrack | undefined }) {
  const pv = row.planVsMarket;
  if (!pv) return null;
  const sum = track?.trackSummary ?? null;
  const wider = sum ? sum.widerThanPlan >= sum.narrowerThanPlan : pv.marketMinusPlanPts > 0;
  const lo = sum && sum.minPts !== null && sum.maxPts !== null ? Math.min(Math.abs(sum.minPts), Math.abs(sum.maxPts)) : null;
  const hi = sum && sum.minPts !== null && sum.maxPts !== null ? Math.max(Math.abs(sum.minPts), Math.abs(sum.maxPts)) : null;
  const span = lo !== null && hi !== null ? (hi - lo < 0.05 ? `${hi.toFixed(1)} points` : `${lo.toFixed(1)} to ${hi.toFixed(1)} points`) : null;
  return (
    <section className={styles.band} aria-label={`${row.pair.companyName}: the market against the issuer's plan`}>
      <div className={styles.bandCell}>
        <h4 className="label">What a sale loses now</h4>
        <p className={styles.bandFigure}>
          <Fig source={row.gapNow.source} note="Best route, every fee netted. Our arithmetic on the quote.">
            <span className="mono">{fmtPct(pv.executableGapPct)}</span>
          </Fig>{" "}
          under par
        </p>
        <p className={ui.fine}>
          On the best route for one share-equivalent.
          {pv.poolGapPct !== null && Math.abs(pv.poolGapPct - pv.executableGapPct) >= 0.05 ? (
            <>
              {" "}
              Straight into the conversion pool it is <span className="mono">{fmtPct(pv.poolGapPct)}</span>.
            </>
          ) : null}
        </p>
      </div>

      <div className={styles.bandCell}>
        <h4 className="label">What the issuer&apos;s plan says today</h4>
        <p className={styles.bandFigure}>
          <Fig source={pv.sources[0] ?? row.issuer?.source} note="The mark discount in force plus the stated cost of converting. The sum is ours.">
            <span className="mono">{fmtPct(pv.planGapPct)}</span>
          </Fig>{" "}
          under par
        </p>
        <p className={ui.fine}>
          A <span className="mono">{fmtPct(pv.markDiscountPct)}</span> mark discount plus the <span className="mono">{fmtPct(pv.conversionCostPct, 0)}</span>{" "}
          cost of converting.
          {pv.nextStep ? (
            <>
              {" "}
              Next step: <span className="mono">{fmtPct(pv.nextStep.markDiscountPct)}</span> from {fmtDate(pv.nextStep.date)}.
            </>
          ) : null}
          {pv.zeroDate ? <> It reaches 0% on {fmtDate(pv.zeroDate)}, leaving the cost.</> : null}
        </p>
      </div>

      <div className={`${styles.bandCell} ${styles.bandTrack}`}>
        <h4 className="label">The pool against that plan, as far as it can be measured</h4>
        {sum && sum.days > 0 && track ? (
          <>
            <TrackTicks points={track.track} company={row.pair.companyName} />
            <p className={styles.bandLine}>
              The pool closed {wider ? "further under par than" : "closer to par than"} the plan on{" "}
              <span className="mono">{wider ? sum.widerThanPlan : sum.narrowerThanPlan}</span> of{" "}
              <span className="mono">{sum.days}</span> days{sum.from ? ` since ${fmtDate(sum.from)}` : ""}
              {span ? `, by ${span}` : ""}.
            </p>
            <p className={ui.fine}>
              The issuer publishes the step in force and the steps ahead, never the ones behind, so no earlier day can be
              measured. The start date is worked out from the {track.stepSpacingDays ?? 21}-day spacing of the steps. A daily
              close carries up to a point of fee noise.
            </p>
          </>
        ) : (
          <p className={ui.fine}>No daily close has been measured against the step in force yet.</p>
        )}
      </div>
    </section>
  );
}

function Entry({ row, nowMs, track }: { row: LedgerRow; nowMs: number; track: PlanTrack | undefined }) {
  const cost = row.pair.conversion.conversionCostPct;
  const plan = row.issuer;
  return (
    <article className={styles.entry} aria-labelledby={`ledger-${row.company}`}>
      <header className={styles.entryHead}>
        <div className={styles.name}>
          <h3 id={`ledger-${row.company}`} className="display">
            {row.pair.locked.name}
          </h3>
          <p>
            <Addr value={row.pair.locked.mint} label="Locked token mint" />
            <span>converts into {row.pair.ticker}</span>
            <Addr value={row.pair.publicShare.mint} label="Public share mint" />
          </p>
        </div>

        <div className={styles.gap}>
          <p className="label">A sale of one share-equivalent gets</p>
          <p className={`display ${styles.gapFigure}`}>
            <Fig source={row.gapNow.source}>
              <Count value={row.gapNow.ratioOfPar} kind="ratio" dp={3} from={1} />
            </Fig>
          </p>
          <p className={styles.gapSub}>
            <span className="mono">{fmtPct(row.gapNow.underParPct)}</span> under par
          </p>
        </div>

        <div className={styles.visual}>
          <p className="label">The price a sale really gets, by size</p>
          <DepthPlumb row={row} />
        </div>

        <div className={styles.visual}>
          <p className="label">
            Backing unlocks, <span className="mono">{row.daysToFinalUnlock}</span> days to the end of the plan
          </p>
          <UnlockBar row={row} nowMs={nowMs} />
        </div>
      </header>

      {row.locked.paused ? (
        <p className={ui.notice} role="status">
          <span>
            <strong>The issuer has paused this mint.</strong> Transfers, swaps and par orders on it fail until it is unpaused.
            The figures here are the last ones read before the pause.
          </span>
        </p>
      ) : null}

      <PlanBand row={row} track={track} />

      <div className={styles.cols}>
        <section>
          <h4 className="label">Selling the token for {row.pair.ticker}</h4>
          <dl>
            {SIZES.map((size) => {
              const q = quote(row, size, "sell");
              return (
                <Leader key={size} label={SIZE_LABEL[size]}>
                  {q ? (
                    <Fig source={q.source}>
                      <span className="mono">{fmtRatio(q.ratioOfPar)}</span>
                    </Fig>
                  ) : (
                    <Missing />
                  )}
                </Leader>
              );
            })}
          </dl>
          <p className={ui.fine}>Shares received per share-equivalent sold, every fee netted.</p>
        </section>

        <section>
          <h4 className="label">Buying the token with {row.pair.ticker}</h4>
          <dl>
            {SIZES.map((size) => {
              const q = quote(row, size, "buy");
              return (
                <Leader key={size} label={SIZE_LABEL[size]}>
                  {q ? (
                    <Fig source={q.source}>
                      <span className="mono">{fmtRatio(q.ratioOfPar)}</span>
                    </Fig>
                  ) : (
                    <Missing />
                  )}
                </Leader>
              );
            })}
          </dl>
          <p className={ui.fine}>
            Shares paid per share-equivalent received.
            {row.roundTrip[0] ? ` Buying and selling straight back costs ${fmtPct(row.roundTrip[0].costPct, 2)}.` : ""}
          </p>
        </section>

        <section>
          <h4 className="label">Pool, fee and plan</h4>
          <dl>
            <Leader label="Pool reserve">
              {row.pool ? (
                <Fig source={row.pool.source}>
                  <span className="mono">{fmtCompactUsd(row.pool.reserveUsd)}</span>
                </Fig>
              ) : (
                <Missing what="not read" />
              )}
            </Leader>
            <Leader label="Traded in 24 h">
              {row.pool ? (
                <Fig source={row.pool.source}>
                  <span className="mono">{fmtCompactUsd(row.pool.volume24hUsd)}</span>
                </Fig>
              ) : (
                <Missing what="not read" />
              )}
            </Leader>
            <Leader label={`Transfer fee, epoch ${row.locked.epoch}`}>
              <Fig source={row.locked.sources[0]}>
                <span className="mono">{fmtPct(row.locked.transferFeeBpsNow / 100)}</span>
              </Fig>
            </Leader>
            <Leader label="Issuer's discount now">
              {plan && plan.markDiscountNowPct !== null ? (
                <Fig source={plan.source}>
                  <span className="mono">{fmtPct(plan.markDiscountNowPct)}</span>
                </Fig>
              ) : (
                <Missing what="not read" />
              )}
            </Leader>
            <Leader label="Cost of converting">
              {cost === null ? (
                "not stated"
              ) : (
                <Fig source={row.pair.conversion.sources[0]}>
                  <span className="mono">{fmtPct(cost, 0)}</span>
                </Fig>
              )}
            </Leader>
            {row.holderAccounts !== null ? (
              <Leader label="Wallets with a balance">
                <span className="mono">{fmtInt(row.holderAccounts)}</span>
              </Leader>
            ) : null}
          </dl>
          <p className={ui.fine}>
            Pool <Addr value={row.pair.conversionPool.address} label="Conversion pool" /> on {row.pair.conversionPool.dex}.
          </p>
        </section>

        <section>
          <h4 className="label">What the issuer can still do</h4>
          <ul className={styles.powers}>
            {POWERS.map((p) => {
              const on = Boolean(row.issuerPowers[p.key]);
              return (
                <li key={p.key} className={on ? styles.powerOn : undefined}>
                  <span aria-hidden="true" />
                  {p.label}
                  <span className="visually-hidden">{on ? ": yes" : ": no"}</span>
                </li>
              );
            })}
          </ul>
          <p className={ui.fine}>
            Read from the mint account.
            {row.issuerPowers.singleAuthority ? (
              <>
                {" "}
                One key holds every power: <Addr value={row.issuerPowers.singleAuthority} label="Issuer authority" />
              </>
            ) : null}
          </p>
        </section>
      </div>
      <SourceLine sources={row.sources} own="Fractions of par and days are our arithmetic." />
    </article>
  );
}

interface Props {
  tracks: Record<CompanyKey, PlanTrack>;
  /** cache windows in seconds, as the server applies them */
  windows: { quotes: number; base: number };
}

export function Ledger({ tracks, windows }: Props) {
  const ledger = useLedger();
  const nowMs = Date.parse(ledger.value.asOf);
  const warnings = [...new Set(ledger.value.warnings)];
  return (
    <div className={styles.ledger}>
      <div className={styles.status}>
        <div>
          <LiveBadge status={ledger.status} asOf={ledger.value.asOf} what="Quotes read" />
          <p className={styles.windows}>
            Quotes are read again at most {every(windows.quotes)}; prices, pool figures and the issuer&apos;s plan at most{" "}
            {every(windows.base)}.
          </p>
        </div>
        <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`} onClick={ledger.refresh} disabled={ledger.loading}>
          {ledger.loading ? "Reading" : "Read again"}
        </button>
      </div>
      {warnings.length > 0 ? (
        <ul className={styles.warnings} aria-label="Parts of this reading that come from the saved copy">
          {warnings.map((w) => (
            <li key={w}>{plainDates(w)}</li>
          ))}
        </ul>
      ) : null}
      {ledger.value.data.rows.map((row) => (
        <Entry key={row.company} row={row} nowMs={nowMs} track={tracks[row.company]} />
      ))}
    </div>
  );
}
