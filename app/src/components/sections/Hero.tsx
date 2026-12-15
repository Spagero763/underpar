"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { animate, motion, useReducedMotion } from "framer-motion";
import { scaleLinear } from "d3-scale";
import type { CompanyKey } from "@underpar/core/types";
import { useLedger } from "@/components/LedgerProvider";
import { Count } from "@/components/ui/Count";
import { Fig } from "@/components/ui/Fig";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { Segmented } from "@/components/ui/Segmented";
import { SourceLine } from "@/components/ui/SourceLine";
import { hatchPath, linePath, monthTicks, nearestIndex, stepPath, useBox, type Pt } from "@/components/chart/util";
import { fmtDate, fmtDayMonth, fmtMonth, fmtPct, fmtRatio, fmtUsd } from "@/lib/format";
import { planAt, planSteps, type RatioSeries } from "@/lib/series";
import { springDrop } from "@/lib/motion";
import type { Source } from "@underpar/core/types";
import styles from "./Hero.module.css";

interface Props {
  series: Record<CompanyKey, RatioSeries>;
  seriesSources: Record<CompanyKey, Source[]>;
}

const COMPANIES: { value: CompanyKey; label: string }[] = [
  { value: "anthropic", label: "Anthropic" },
  { value: "spacex", label: "SpaceX" },
];

const draw = { type: "spring", stiffness: 38, damping: 18 } as const;

export function Hero({ series, seriesSources }: Props) {
  const ledger = useLedger();
  const reduced = useReducedMotion();
  const [company, setCompany] = useState<CompanyKey>("anthropic");
  const [scrub, setScrub] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const playback = useRef<ReturnType<typeof animate> | null>(null);
  const [ref, box] = useBox<HTMLDivElement>({ w: 1192, h: 440 });

  const row = ledger.value.data.rows.find((r) => r.company === company) ?? ledger.value.data.rows[0]!;
  const s = series[company];
  const peer = company === "anthropic" ? series.spacex : null;
  const liveRatio = row.gapNow.ratioOfPar;
  const cost = row.pair.conversion.conversionCostPct ?? 0;
  const netAtEnd = row.pair.conversion.netRatioAtFullUnlock ?? 1 - cost / 100;
  const endT = Date.parse(`${row.pair.finalUnlockDate}T00:00:00Z`);
  const wide = box.w >= 720;

  const geo = useMemo(() => {
    const m = { t: 30, r: 2, b: 38, l: wide ? 0 : 34 };
    const pts = s.points;
    const t0 = pts[0]?.[0] ?? endT - 1;
    const tLast = pts[pts.length - 1]?.[0] ?? t0;
    const steps = planSteps(row.issuer).filter((p) => p.t <= endT);
    const low = Math.min(liveRatio, ...pts.map((p) => p[1]), ...steps.map((p) => p.net));
    const floor = Math.min(0.5, Math.floor(low * 10) / 10);
    const span = Math.max(1, endT - t0);
    const natural = (tLast - t0) / span;
    const share = endT <= tLast ? 1 : Math.min(0.8, Math.max(wide ? 0.46 : 0.56, natural));
    const split = m.l + (box.w - m.r - m.l) * share;
    const x = scaleLinear().domain([t0, tLast, Math.max(endT, tLast + 1)]).range([m.l, split, box.w - m.r]);
    const y = scaleLinear().domain([floor, 1]).range([box.h - m.b, m.t]);
    const trace: Pt[] = pts.map((p) => ({ x: x(p[0]), y: y(p[1]) }));
    const now: Pt = { x: x(tLast), y: y(liveRatio) };
    const plan: Pt[] = steps.map((p) => ({ x: x(Math.max(p.t, t0)), y: y(p.net) }));
    const peerPts = peer?.points ?? [];
    const peerT0 = peerPts[0]?.[0] ?? 0;
    const peerTrace: Pt[] = peerPts
      .map((p) => ({ t: t0 + (p[0] - peerT0), r: p[1] }))
      .filter((p) => p.t <= endT)
      .map((p) => ({ x: x(p.t), y: y(Math.max(floor, p.r)) }));
    const first = steps[0];
    const last = steps[steps.length - 1];
    if (first && last) plan.push({ x: x(endT), y: y(last.net) });
    const grid: number[] = [];
    for (let v = 0.9; v >= floor - 1e-9; v -= 0.1) grid.push(Math.round(v * 10) / 10);
    return {
      m,
      x,
      y,
      trace,
      xs: trace.map((p) => p.x),
      now,
      plan,
      planPath: stepPath(plan),
      peerPath: linePath(peerTrace),
      peerEnd: peerTrace[peerTrace.length - 1] ?? null,
      tracePath: linePath([...trace, now]),
      hatch: hatchPath([...trace, now], y(1), wide ? 5 : 4),
      grid,
      parY: y(1),
      netY: y(netAtEnd),
      baseY: box.h - m.b,
      months: monthTicks(t0, endT).filter((t) => x(t) > 130 && x(t) < box.w - 96 && Math.abs(x(t) - split) > 44),
      split,
      broken: Math.abs(share - natural) > 0.04,
      t0,
      tLast,
    };
  }, [s, peer, row.issuer, liveRatio, endT, box.w, box.h, netAtEnd, wide]);

  const stop = useCallback(() => {
    playback.current?.stop();
    playback.current = null;
    setPlaying(false);
  }, []);

  useEffect(() => stop, [stop]);

  const pick = (c: CompanyKey) => {
    stop();
    setScrub(null);
    setCompany(c);
  };

  const scrubTo = (clientX: number, el: SVGElement) => {
    const svg = el.ownerSVGElement ?? (el as SVGSVGElement);
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * box.w;
    setScrub(nearestIndex(geo.xs, px));
  };

  const replay = () => {
    if (playing) {
      stop();
      setScrub(null);
      return;
    }
    const n = s.points.length;
    if (n < 2) return;
    setPlaying(true);
    playback.current = animate(0, n - 1, {
      duration: reduced ? 0.01 : Math.min(9, Math.max(4, n / 28)),
      ease: "linear",
      onUpdate: (v) => setScrub(Math.round(v)),
      onComplete: () => {
        playback.current = null;
        setPlaying(false);
        setScrub(null);
      },
    });
  };

  const point = scrub === null ? null : (s.points[scrub] ?? null);
  const shown = point ? point[1] : liveRatio;
  const cursor: Pt = point && scrub !== null ? (geo.trace[scrub] ?? geo.now) : geo.now;
  const under = (1 - shown) * 100;
  const readoutLeft = Math.min(Math.max(cursor.x, 96), box.w - 96);
  const sources = [...row.sources, ...seriesSources[company]];
  // the issuer stamps the step in force with the day it was read, which can fall after the last price point
  const plan = planSteps(row.issuer);
  const planNow = planAt(plan, geo.tLast) ?? plan[0] ?? null;
  const peerNow = useMemo(() => {
    if (!peer || peer.points.length === 0) return null;
    const age = geo.tLast - geo.t0;
    const start = peer.points[0]![0];
    let best = peer.points[0]!;
    for (const p of peer.points) {
      if (Math.abs(p[0] - start - age) < Math.abs(best[0] - start - age)) best = p;
    }
    return { ratio: best[1], days: Math.round(age / 86_400_000) };
  }, [peer, geo.tLast, geo.t0]);

  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.top}>
        <Segmented label="Company" value={company} options={COMPANIES} onChange={pick} />
        <LiveBadge status={ledger.status} asOf={ledger.value.asOf} what="Quote read" />
      </div>

      <div className={styles.statement}>
        <h1 id="hero-title" className={styles.sentence}>
          <span className={styles.lead}>
            {point ? (
              <>
                On <span className={styles.when}>{fmtDate(point[0])}</span> one {row.pair.companyName} share-equivalent was priced at
              </>
            ) : (
              <>One {row.pair.companyName} share-equivalent buys</>
            )}
          </span>
          <span className={`display ${styles.figure}`}>
            <Fig source={point ? (seriesSources[company][0] ?? null) : row.gapNow.source}>
              <Count value={shown} kind="ratio" dp={3} from={1} quick={point !== null} />
            </Fig>
          </span>
          <span className={`display ${styles.tail}`}>
            of an {row.pair.ticker} share.
          </span>
        </h1>

        <dl className={styles.facts}>
          <div>
            <dt className="label">A sale gets {point ? "that day" : "now"}</dt>
            <dd>
              <span className={`mono ${styles.factLive}`}>{fmtRatio(shown)}</span>
              <span className={styles.factNote}>{fmtPct(under)} under par</span>
            </dd>
          </div>
          <div>
            <dt className="label">The issuer&rsquo;s plan today, net of its {cost}% cost</dt>
            <dd>
              {planNow && row.issuer ? (
                <>
                  <Fig source={row.issuer.source}>
                    <span className="mono">{fmtRatio(planNow.net)}</span>
                  </Fig>
                  <span className={styles.factNote}>read {fmtDate(row.issuer.source.fetchedAt)}</span>
                </>
              ) : (
                <span className={styles.factNote}>not read</span>
              )}
            </dd>
          </div>
          {peerNow ? (
            <div>
              <dt className="label">SpaceX, {peerNow.days} days after its own listing</dt>
              <dd>
                <Fig source={seriesSources.spacex[0]}>
                  <span className="mono">{fmtRatio(peerNow.ratio)}</span>
                </Fig>
              </dd>
            </div>
          ) : null}
          <div>
            <dt className="label">The plan ends at {fmtRatio(netAtEnd, 2)} on</dt>
            <dd>
              <Fig source={row.pair.conversion.sources[0]}>
                <span className="mono">{fmtDate(row.pair.finalUnlockDate)}</span>
              </Fig>
              <span className={styles.factNote}>{row.daysToFinalUnlock} days from now</span>
            </dd>
          </div>
        </dl>
      </div>

      <figure className={styles.figureWrap}>
        <div className={styles.chart} ref={ref}>
          <div className={styles.parBleed} style={{ top: geo.parY }} aria-hidden="true" />
          <svg
            key={company}
            width="100%"
            height="100%"
            viewBox={`0 0 ${box.w} ${box.h}`}
            role="img"
            aria-label={`${row.pair.companyName} locked token as a fraction of the public share since listing, under a line at par, with the issuer's conversion plan to ${fmtDate(row.pair.finalUnlockDate)}.`}
            className={styles.svg}
          >
            <defs>
              <clipPath id={`reveal-${company}`}>
                <motion.rect
                  x="0"
                  y="0"
                  height={box.h}
                  suppressHydrationWarning
                  initial={reduced ? false : { width: 0 }}
                  animate={{ width: box.w }}
                  transition={{ ...draw, delay: 0.25 }}
                />
              </clipPath>
              <clipPath id={`past-${company}`}>
                <rect x="0" y="0" width={Math.max(0, cursor.x)} height={box.h} />
              </clipPath>
            </defs>

            {geo.grid.map((v) => (
              <g key={v}>
                <line x1={geo.m.l} x2={box.w} y1={geo.y(v)} y2={geo.y(v)} className={styles.grid} />
                <text x={wide ? -14 : geo.m.l - 7} y={geo.y(v) + 4} textAnchor="end" className={styles.axis}>
                  {v.toFixed(2)}
                </text>
              </g>
            ))}

            {geo.months.map((t) => (
              <g key={t}>
                <line x1={geo.x(t)} x2={geo.x(t)} y1={geo.baseY} y2={geo.baseY + 6} className={styles.tick} />
                <text x={geo.x(t)} y={geo.baseY + 22} textAnchor="middle" className={styles.axis}>
                  {fmtMonth(t)}
                  {new Date(t).getUTCMonth() === 0 ? ` ${new Date(t).getUTCFullYear()}` : ""}
                </text>
              </g>
            ))}
            <line x1={geo.m.l} x2={box.w} y1={geo.baseY} y2={geo.baseY} className={styles.base} />
            <text x={geo.m.l} y={geo.baseY + 22} className={styles.axisStrong}>
              Listed {wide ? fmtDate(s.listingDate) : fmtDayMonth(s.listingDate)}
            </text>
            <line x1={geo.split} x2={geo.split} y1={geo.baseY} y2={geo.baseY + 6} className={styles.tickStrong} />
            <text x={geo.split} y={geo.baseY + 22} textAnchor="middle" className={styles.axisStrong}>
              Today
            </text>
            {geo.broken ? (
              <path
                d={`M${geo.split + 9},${geo.baseY + 5}l4,-10M${geo.split + 14},${geo.baseY + 5}l4,-10`}
                className={styles.breakMark}
              >
                <title>The time axis changes scale here: days since listing on the left, the months ahead on the right.</title>
              </path>
            ) : null}
            <text x={box.w} y={geo.baseY + 22} textAnchor="end" className={styles.axisStrong}>
              {fmtDate(row.pair.finalUnlockDate)}
            </text>

            <g clipPath={`url(#reveal-${company})`}>
              <path d={geo.hatch} className={styles.hatchFaint} />
              <path d={geo.hatch} className={styles.hatch} clipPath={`url(#past-${company})`} />
            </g>

            {/* drawn first, so the plan's label keeps its ground behind it where the two cross */}
            {geo.peerEnd ? (
              <motion.path
                d={geo.peerPath}
                className={styles.peer}
                suppressHydrationWarning
                initial={reduced ? false : { pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ ...draw, delay: 0.6 }}
              />
            ) : null}

            {geo.plan.length > 1 ? (
              <>
                <motion.path
                  d={geo.planPath}
                  className={styles.plan}
                  suppressHydrationWarning
                  initial={reduced ? false : { pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ ...draw, delay: 0.9 }}
                />
                <motion.g
                  suppressHydrationWarning
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 1.6, duration: 0.4 }}
                >
                  <rect x={box.w - 7} y={geo.netY - 3.5} width="7" height="7" className={styles.planEnd} />
                  <text x={box.w - 12} y={geo.netY + 18} textAnchor="end" className={styles.note}>
                    {fmtRatio(netAtEnd, 2)} net of the {cost}% cost
                  </text>
                  <text
                    x={(geo.plan[Math.min(2, geo.plan.length - 1)]?.x ?? 0) + 8}
                    y={(geo.plan[Math.min(2, geo.plan.length - 1)]?.y ?? 0) + 18}
                    className={styles.note}
                  >
                    {wide ? "The issuer’s conversion plan, net of its cost" : "Issuer’s plan, net"}
                  </text>
                </motion.g>
              </>
            ) : null}

            {geo.peerEnd ? (
              <>
                <motion.text
                  x={geo.peerEnd.x}
                  y={geo.peerEnd.y - 14}
                  textAnchor="end"
                  className={styles.peerLabel}
                  suppressHydrationWarning
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 1.6, duration: 0.4 }}
                >
                  SpaceX at the same age
                </motion.text>
              </>
            ) : null}

            <motion.path
              d={geo.tracePath}
              className={styles.trace}
              suppressHydrationWarning
              initial={reduced ? false : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ ...draw, delay: 0.25 }}
            />

            <text x={wide ? -14 : geo.m.l - 7} y={geo.parY + 4} textAnchor="end" className={styles.parLabel}>
              1.00
            </text>
            <text x={box.w} y={geo.parY - 9} textAnchor="end" className={styles.parNote}>
              Par: one share-equivalent for one {row.pair.ticker} share
            </text>

            <line x1={cursor.x} x2={cursor.x} y1={geo.parY} y2={geo.baseY} className={styles.cursorLine} style={{ opacity: point ? 1 : 0 }} />
            <motion.g
              suppressHydrationWarning
              initial={reduced ? false : { y: geo.parY - geo.now.y, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ ...springDrop, delay: 1.3 }}
            >
              <line x1={cursor.x} x2={cursor.x} y1={geo.parY} y2={cursor.y} className={styles.plumb} />
              <circle cx={cursor.x} cy={cursor.y} r="6" className={styles.dot} />
            </motion.g>

            <rect
              x="0"
              y={geo.parY}
              width={Math.min(box.w, geo.now.x + 28)}
              height={geo.baseY - geo.parY + 30}
              className={styles.hit}
              onPointerMove={(e) => {
                if (playing) return;
                if (e.pointerType === "mouse" || e.buttons > 0) scrubTo(e.clientX, e.currentTarget);
              }}
              onPointerDown={(e) => {
                stop();
                scrubTo(e.clientX, e.currentTarget);
              }}
              onPointerLeave={(e) => {
                if (e.pointerType === "mouse" && !playing) setScrub(null);
              }}
            />

            <g
              role="slider"
              tabIndex={0}
              aria-label="Scrub the replay by day"
              aria-valuemin={0}
              aria-valuemax={Math.max(0, s.points.length - 1)}
              aria-valuenow={scrub ?? Math.max(0, s.points.length - 1)}
              aria-valuetext={point ? `${fmtDate(point[0])}, ${fmtRatio(point[1])} of par` : `Now, ${fmtRatio(liveRatio)} of par`}
              className={styles.handle}
              onKeyDown={(e) => {
                const n = s.points.length - 1;
                const at = scrub ?? n;
                if (e.key === "ArrowLeft") setScrub(Math.max(0, at - 1));
                else if (e.key === "ArrowRight") setScrub(at >= n ? null : at + 1);
                else if (e.key === "Home") setScrub(0);
                else if (e.key === "End" || e.key === "Escape") setScrub(null);
                else return;
                stop();
                e.preventDefault();
              }}
            >
              <path d={`M${cursor.x},${geo.baseY - 7}l7,7l-7,7l-7,-7z`} />
            </g>
          </svg>

          <div
            className={styles.readout}
            style={{ left: `${(readoutLeft / box.w) * 100}%`, top: Math.min(cursor.y + 16, geo.baseY - 74), opacity: point ? 1 : 0 }}
            aria-hidden={!point}
          >
            {point ? (
              <>
                <span className="mono">{fmtDate(point[0])}</span>
                <span>
                  Token <span className="mono">{fmtUsd(point[2], 2)}</span>
                </span>
                <span>
                  Share <span className="mono">{fmtUsd(point[3], 2)}</span>
                </span>
              </>
            ) : null}
          </div>

          <div
            className={styles.nowTag}
            style={{ left: `${(geo.now.x / box.w) * 100}%`, top: geo.now.y, opacity: point ? 0 : 1 }}
            aria-hidden="true"
          >
            Now <span className="mono">{fmtRatio(liveRatio)}</span>
          </div>
        </div>

        <figcaption className={styles.caption}>
          <p>
            The blue line is the token&rsquo;s price divided by the public share&rsquo;s, day by day since listing
            {s.intraday ? ", with pool candles for the first days" : ""}. Every ruled line under par is that day&rsquo;s distance.
            Move across it to read any day. The orange mark is the price a sale gets right now.
            {peer ? " The thin blue line is SpaceX, laid over the same number of days after its own listing." : ""}
            {geo.broken ? " The time axis is wider before today than after it." : ""}
          </p>
          <button type="button" className={styles.replay} onClick={replay}>
            <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true">
              {playing ? <path d="M1 1h3v10H1zM7 1h3v10H7z" fill="currentColor" /> : <path d="M1 1l9 5-9 5z" fill="currentColor" />}
            </svg>
            {playing ? "Stop" : "Replay from the listing"}
          </button>
        </figcaption>
        <SourceLine sources={sources} own="The fraction of par is our arithmetic on those prices." />
      </figure>
    </section>
  );
}
