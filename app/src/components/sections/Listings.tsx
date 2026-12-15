"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion, useScroll, useSpring } from "framer-motion";
import { scaleLinear } from "d3-scale";
import type { CompanyKey } from "@underpar/core/types";
import { SourceLine } from "@/components/ui/SourceLine";
import { DAY, linePath, monthTicks, stepPath, useBox, type Box, type Pt } from "@/components/chart/util";
import { fmtDate, fmtDayMonth, fmtMonth, fmtPct, fmtUsd } from "@/lib/format";
import type { StoryData } from "@/lib/story";
import styles from "./Listings.module.css";

type Mode = "usd" | "ratio";

interface Step {
  id: string;
  company: CompanyKey;
  mode: Mode;
  window: (d: StoryData) => [number, number];
  share: boolean;
  hatch: boolean;
  medians: boolean;
  plan: boolean;
  hedge: boolean;
  title: (d: StoryData) => string;
  body: (d: StoryData) => ReactNode;
}

const planEnd = (d: StoryData) => Date.parse(`${d.planZeroDate}T00:00:00Z`);
const B = ({ children }: { children: ReactNode }) => <strong>{children}</strong>;

const STEPS: Step[] = [
  {
    id: "one-price",
    company: "spacex",
    mode: "usd",
    window: (d) => [d.listingT - 60 * DAY, d.listingT - DAY],
    share: false,
    hatch: false,
    medians: false,
    plan: false,
    hedge: false,
    title: () => "Before the listing there is one price",
    body: (d) => (
      <>
        {d.tokenName} is a token backed by shares nobody could yet buy on a market. The night before the public share token
        began trading it changed hands at <B>{d.before ? fmtUsd(d.before.tokenUsd, 2) : "its own price"}</B> per
        share-equivalent. There was nothing to measure it against.
      </>
    ),
  },
  {
    id: "two-prices",
    company: "spacex",
    mode: "usd",
    window: (d) => [d.listingT - 24 * DAY, d.listingT + 16 * DAY],
    share: true,
    hatch: true,
    medians: false,
    plan: false,
    hedge: false,
    title: (d) => `${fmtDate(d.first.date)}: now there are two`,
    body: (d) => (
      <>
        The public share token starts trading. At 00:00 UTC that morning, before the session, the locked token already stood{" "}
        <B>{fmtPct(d.first.underPct)}</B> under it.{" "}
        {d.second ? (
          <>
            One day later the gap was <B>{fmtPct(d.second.underPct)}</B>: the share at {fmtUsd(d.second.shareUsd, 2)}, the token
            at {fmtUsd(d.second.tokenUsd, 2)}.
          </>
        ) : null}{" "}
        The same company, two prices, because one of them is locked.
      </>
    ),
  },
  {
    id: "par",
    company: "spacex",
    mode: "ratio",
    window: (d) => [d.listingT, d.endT],
    share: true,
    hatch: true,
    medians: false,
    plan: false,
    hedge: false,
    title: () => "Divide one by the other",
    body: () => (
      <>
        Do that and the share becomes a flat line at <B>1.00</B>. That line is par. The token is whatever fraction of a share
        it fetches, and every ruled line beneath par is one day of the distance a holder would give up by selling.
      </>
    ),
  },
  {
    id: "medians",
    company: "spacex",
    mode: "ratio",
    window: (d) => [d.listingT, d.endT],
    share: true,
    hatch: true,
    medians: true,
    plan: false,
    hedge: false,
    title: () => "It closes slowly",
    body: (d) => {
      const first = d.monthly[0];
      const last = d.monthly[d.monthly.length - 1];
      return (
        <>
          Take the middle day of each month.{" "}
          {first && last ? (
            <>
              The gap was <B>{fmtPct(first.medianUnderParPct)}</B> in {first.label.split(" ")[0]} and{" "}
              <B>{fmtPct(last.medianUnderParPct)}</B> so far in {last.label.split(" ")[0]}:{" "}
              {d.monthly.map((m) => m.medianUnderParPct.toFixed(1)).join(", ")}.
            </>
          ) : null}{" "}
          Six months after the listing the token still does not buy a whole share.
        </>
      );
    },
  },
  {
    id: "plan",
    company: "spacex",
    mode: "ratio",
    window: (d) => [d.listingT, planEnd(d)],
    share: true,
    hatch: true,
    medians: false,
    plan: true,
    hedge: false,
    title: () => "On a timetable the issuer publishes",
    body: (d) => (
      <>
        The backing shares unlock in parts
        {d.unlocks.length > 0 ? (
          <>
            {" "}
            (
            {d.unlocks
              .map((u) => `${u.backingPct === null ? "part" : `about ${u.backingPct}%`} on ${fmtDate(u.date)}`)
              .join(", ")}
            )
          </>
        ) : null}
        , and the issuer posts the discount it plans to offer conversion at, stepping down to 0% on{" "}
        <B>{fmtDate(d.planZeroDate)}</B>. Converting costs {d.conversionCostPct}% on top, so the staircase here ends at{" "}
        {(1 - d.conversionCostPct / 100).toFixed(2)}, not at 1.00. The market trades around the plan. Nobody shows the two
        together.
      </>
    ),
  },
  {
    id: "hedge",
    company: "spacex",
    mode: "ratio",
    window: (d) => [d.listingT, d.endT],
    share: true,
    hatch: true,
    medians: false,
    plan: false,
    hedge: true,
    title: () => "What the wait was worth",
    body: (d) =>
      d.hedged ? (
        <>
          Buy the token, sell the same dollars of the share short, and hold. Started on any day from {fmtDayMonth(d.hedged.from)}{" "}
          to {fmtDayMonth(d.hedged.to)} and held to {fmtDate(d.hedged.end)}, that made between{" "}
          <B>{d.hedged.minPts.toFixed(1)}</B> and <B>{d.hedged.maxPts.toFixed(1)}</B> percentage points, median{" "}
          <B>{d.hedged.medianPts.toFixed(1)}</B>, before funding and fees. The start day matters: that is the range across{" "}
          {d.hedged.starts} starts, not one number.
        </>
      ) : (
        <>The hedged result is not in this reading.</>
      ),
  },
  {
    id: "anthropic-listing",
    company: "anthropic",
    mode: "usd",
    window: (d) => [d.listingT - 24 * DAY, d.endT],
    share: true,
    hatch: true,
    medians: false,
    plan: false,
    hedge: false,
    title: (d) => `Then Anthropic, ${fmtDate(d.first.date)}`,
    body: (d) => (
      <>
        Listed on Nasdaq as ANT. At 00:00 UTC that day the locked token was <B>{fmtPct(d.first.underPct)}</B> under the public
        share token.{" "}
        {d.second ? (
          <>
            A day later, <B>{fmtPct(d.second.underPct)}</B>: the token had lost{" "}
            <B>{fmtPct(Math.abs(d.second.tokenChangePct))}</B> of its price across the session, from{" "}
            {fmtUsd(d.first.tokenUsd, 2)} to {fmtUsd(d.second.tokenUsd, 2)}.
          </>
        ) : null}
      </>
    ),
  },
  {
    id: "anthropic-now",
    company: "anthropic",
    mode: "ratio",
    window: (d) => [d.listingT, planEnd(d)],
    share: true,
    hatch: true,
    medians: false,
    plan: true,
    hedge: false,
    title: () => "And this is where it stands",
    body: (d) => (
      <>
        <B>{fmtPct(d.latest.underPct)}</B> under on {fmtDate(d.latest.date)}, about where SpaceX was in its first month. The
        issuer expects the backing in {d.unlocks.length} parts and its plan reaches 0% on <B>{fmtDate(d.planZeroDate)}</B>.
        Hold, sell, or buy against the share: the rest of this page is the numbers for that decision.
      </>
    ),
  },
];

const morph = { type: "spring", stiffness: 110, damping: 22, mass: 1 } as const;

function ratioOf(p: [number, number, number | null]): number | null {
  return p[2] === null ? null : p[1] / p[2];
}

function layout(d: StoryData, step: Step, box: Box) {
  const m = { t: 44, r: 14, b: 40, l: box.w < 520 ? 34 : 40 };
  const [from, to] = step.window(d);
  const x = scaleLinear().domain([from, to]).range([m.l, box.w - m.r]);
  const two = d.points.filter((p) => p[2] !== null);
  const firstRatio = two[0] ? two[0][1] / (two[0][2] as number) : 1;

  let lo = 0.5;
  let hi = 1;
  if (step.mode === "usd") {
    const vis = d.points.filter((p) => p[0] >= from && p[0] <= to);
    const vals = vis.flatMap((p) => (step.share && p[2] !== null ? [p[1], p[2]] : [p[1]]));
    lo = Math.min(...vals) * 0.9;
    hi = Math.max(...vals) * 1.06;
  } else {
    const ratios = two.map((p) => p[1] / (p[2] as number));
    lo = Math.min(0.5, Math.floor(Math.min(...ratios) * 10) / 10);
  }
  const y = scaleLinear().domain([lo, hi]).range([box.h - m.b, m.t]);

  const token: Pt[] = d.points.map((p) => ({
    x: x(p[0]),
    y: y(step.mode === "usd" ? p[1] : (ratioOf(p) ?? firstRatio)),
  }));
  const share: Pt[] = two.map((p) => ({ x: x(p[0]), y: y(step.mode === "usd" ? (p[2] as number) : 1) }));
  // one stroke per day while that stays calm; a coarser even pitch once days fall closer than 4.5 px
  const perDay = Math.abs(x(DAY) - x(0));
  const stride = Math.max(1, Math.ceil(4.5 / Math.max(perDay, 0.01)));
  let hatch = "";
  for (let i = (two.length - 1) % stride; i < two.length; i += stride) {
    const p = two[i]!;
    const top = y(step.mode === "usd" ? (p[2] as number) : 1);
    const bottom = y(step.mode === "usd" ? p[1] : p[1] / (p[2] as number));
    hatch += `M${Math.round(x(p[0])) + 0.5},${top.toFixed(1)}V${bottom.toFixed(1)}`;
  }

  const yTicks =
    step.mode === "usd"
      ? y.ticks(4).map((v) => ({ v, label: fmtUsd(v, 0) }))
      : Array.from({ length: Math.round((1 - lo) * 10) }, (_, i) => Math.round((0.9 - i * 0.1) * 10) / 10)
          .filter((v) => v >= lo - 1e-9)
          .map((v) => ({ v, label: v.toFixed(2) }));

  const span = to - from;
  const xTicks: { t: number; label: string }[] = [];
  if (span < 50 * DAY) {
    for (let t = d.listingT - 28 * DAY; t <= to; t += 7 * DAY) {
      if (t > from + 2 * DAY && t < to - 2 * DAY && t !== d.listingT) xTicks.push({ t, label: fmtDayMonth(t) });
    }
  } else {
    for (const t of monthTicks(from, to)) {
      if (Math.abs(t - d.listingT) < 12 * DAY) continue;
      const mo = new Date(t).getUTCMonth();
      xTicks.push({ t, label: mo === 0 ? `${fmtMonth(t)} ${new Date(t).getUTCFullYear()}` : fmtMonth(t) });
    }
  }

  const medians = d.monthly.map((mm) => {
    const [yy, mo] = mm.month.split("-").map(Number) as [number, number];
    const a = Math.max(Date.UTC(yy, mo - 1, 1), d.listingT);
    const b = Math.min(Date.UTC(yy, mo, 1), d.endT);
    return { key: mm.month, x1: x(a), x2: x(b), y: y(1 - mm.medianUnderParPct / 100), label: fmtPct(mm.medianUnderParPct) };
  });

  const planPts: Pt[] = d.plan.filter((s) => s.t <= planEnd(d)).map((s) => ({ x: x(Math.max(s.t, d.listingT)), y: y(s.net) }));
  const lastPlan = d.plan[d.plan.length - 1];
  if (lastPlan && planPts.length > 0) planPts.push({ x: x(planEnd(d)), y: y(lastPlan.net) });

  // labels ride the last point that is on screen; in a zoomed window the true last point is far off to the right
  const lastShown = (pts: [number, number, number | null][]) => {
    for (let i = pts.length - 1; i >= 0; i--) if (pts[i]![0] <= to) return i;
    return pts.length - 1;
  };
  const lastToken = token[lastShown(d.points)] ?? { x: 0, y: 0 };
  const lastShare = share[lastShown(two)] ?? { x: 0, y: 0 };
  return {
    m,
    x,
    y,
    tokenPath: linePath(token),
    sharePath: linePath(share),
    hatch,
    stride,
    yTicks,
    xTicks,
    medians,
    planPath: stepPath(planPts),
    planLast: planPts[planPts.length - 1] ?? null,
    listingX: x(d.listingT),
    lastToken,
    lastShare,
    baseY: box.h - m.b,
    parY: y(1),
    hedge: d.hedged
      ? { x1: x(Date.parse(`${d.hedged.from}T00:00:00Z`)), x2: x(Date.parse(`${d.hedged.to}T00:00:00Z`) + DAY) }
      : null,
  };
}

function Stage({ data, step, index }: { data: Record<CompanyKey, StoryData>; step: Step; index: number }) {
  const reduced = useReducedMotion();
  const [ref, box] = useBox<HTMLDivElement>({ w: 760, h: 520 });
  const d = data[step.company];
  const g = useMemo(() => layout(d, step, box), [d, step, box]);
  const t = reduced ? { duration: 0 } : morph;
  const ratio = step.mode === "ratio";
  const narrow = box.w < 520;
  const clip = `story-clip-${step.company}`;

  return (
    <div className={styles.chart} ref={ref}>
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${box.w} ${box.h}`}
        role="img"
        aria-label={`${d.companyName}: ${step.title(d)}. Chart ${index + 1} of ${STEPS.length}.`}
        className={styles.svg}
      >
        <defs>
          <clipPath id={clip}>
            <rect x={g.m.l} y={0} width={Math.max(0, box.w - g.m.l - g.m.r)} height={box.h} />
          </clipPath>
          <pattern id="story-diag" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--live)" strokeWidth="1" />
          </pattern>
        </defs>

        <AnimatePresence initial={false}>
          {g.yTicks.map((tick) => (
            <motion.g
              key={`${step.mode}-${tick.label}`}
              initial={{ opacity: 0, y: g.y(tick.v) }}
              animate={{ opacity: 1, y: g.y(tick.v) }}
              exit={{ opacity: 0 }}
              transition={t}
            >
              <line x1={g.m.l} x2={box.w - g.m.r} className={styles.grid} />
              <text x={g.m.l - 7} y={4} textAnchor="end" className={styles.axis}>
                {tick.label}
              </text>
            </motion.g>
          ))}
        </AnimatePresence>

        <line x1={g.m.l} x2={box.w - g.m.r} y1={g.baseY} y2={g.baseY} className={styles.base} />
        <AnimatePresence initial={false}>
          {g.xTicks.map((tick) => (
            <motion.g
              key={`${step.company}-${tick.t}`}
              initial={{ opacity: 0, x: g.x(tick.t) }}
              animate={{ opacity: 1, x: g.x(tick.t) }}
              exit={{ opacity: 0 }}
              transition={t}
            >
              <line y1={g.baseY} y2={g.baseY + 6} className={styles.tick} />
              <text y={g.baseY + 22} textAnchor="middle" className={styles.axis}>
                {tick.label}
              </text>
            </motion.g>
          ))}
        </AnimatePresence>

        <AnimatePresence mode="wait" initial={false}>
          <motion.g
            key={step.company}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.25 }}
          >
            <motion.g initial={false} animate={{ x: g.listingX, opacity: g.listingX > 24 ? 1 : 0 }} transition={t}>
              <line y1={g.m.t - 16} y2={g.baseY} className={styles.listingLine} />
              <text x={8} y={g.m.t - 20} className={styles.axisStrong}>
                Listed {fmtDate(d.listingT)}
              </text>
            </motion.g>
            <motion.g initial={false} animate={{ x: g.listingX, opacity: g.listingX > 24 ? 0 : ratio ? 1 : 0 }} transition={t}>
              <text x={g.m.l} y={g.baseY + 22} className={styles.axisStrong}>
                {fmtDayMonth(d.listingT)}
              </text>
            </motion.g>

            {g.hedge ? (
              <motion.rect
                y={g.parY}
                height={Math.max(0, g.baseY - g.parY)}
                fill="url(#story-diag)"
                initial={false}
                animate={{ x: g.hedge.x1, width: Math.max(0, g.hedge.x2 - g.hedge.x1), opacity: step.hedge ? 0.5 : 0 }}
                transition={t}
              />
            ) : null}

            <g clipPath={`url(#${clip})`}>
              <AnimatePresence initial={false}>
                <motion.path
                  key={g.stride}
                  className={styles.hatch}
                  initial={{ d: g.hatch, opacity: 0 }}
                  animate={{ d: g.hatch, opacity: step.hatch ? (step.medians || step.hedge ? 0.3 : 0.7) : 0 }}
                  exit={{ opacity: 0 }}
                  transition={t}
                />
              </AnimatePresence>
              <motion.path
                className={styles.share}
                initial={false}
                animate={{ d: g.sharePath, opacity: step.share ? 1 : 0, strokeWidth: ratio ? 1.5 : 2 }}
                transition={t}
              />
              <motion.path className={styles.token} initial={false} animate={{ d: g.tokenPath }} transition={t} />
            </g>

            {g.medians.map((md, i) => (
              <motion.g
                key={md.key}
                initial={false}
                animate={{ opacity: step.medians ? 1 : 0, y: step.medians ? 0 : -10 }}
                transition={reduced ? { duration: 0 } : { ...morph, delay: step.medians ? 0.12 + i * 0.09 : 0 }}
              >
                <line x1={md.x1 + 1} x2={md.x2 - 1} y1={md.y} y2={md.y} className={styles.median} />
                <text x={(md.x1 + md.x2) / 2} y={md.y + 17} textAnchor="middle" className={styles.medianLabel}>
                  {md.label}
                </text>
              </motion.g>
            ))}

            <motion.path
              d={g.planPath}
              className={styles.plan}
              initial={false}
              animate={{ pathLength: step.plan ? 1 : 0, opacity: step.plan ? 1 : 0 }}
              transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 40, damping: 18, delay: step.plan ? 0.35 : 0 }}
            />
            {g.planLast ? (
              <motion.text
                x={g.planLast.x - 6}
                y={g.planLast.y + 18}
                textAnchor="end"
                className={styles.note}
                initial={false}
                animate={{ opacity: step.plan ? 1 : 0 }}
                transition={{ delay: step.plan && !reduced ? 0.9 : 0, duration: reduced ? 0 : 0.3 }}
              >
                {narrow ? "Issuer’s plan, net" : `The issuer’s plan, net of its ${d.conversionCostPct}% cost`}
              </motion.text>
            ) : null}

            <motion.g initial={false} animate={{ x: g.lastToken.x, y: g.lastToken.y }} transition={t}>
              <circle r="4" className={styles.tokenDot} />
              <text x={-8} y={26} textAnchor="end" className={styles.tokenLabel}>
                {narrow ? "Locked token" : d.tokenName}
              </text>
            </motion.g>
            <motion.g
              initial={false}
              animate={{ x: g.lastShare.x, y: g.lastShare.y, opacity: step.share ? 1 : 0 }}
              transition={t}
            >
              <text x={-8} y={-10} textAnchor="end" className={styles.shareLabel}>
                {ratio ? `Par 1.00: one ${d.ticker} share` : `${d.ticker} public share`}
              </text>
            </motion.g>
          </motion.g>
        </AnimatePresence>
      </svg>
    </div>
  );
}

interface Props {
  data: Record<CompanyKey, StoryData>;
}

export function Listings({ data }: Props) {
  const [active, setActive] = useState(0);
  const stepsRef = useRef<HTMLOListElement>(null);
  const { scrollYProgress } = useScroll({ target: stepsRef, offset: ["start center", "end center"] });
  const progress = useSpring(scrollYProgress, { stiffness: 200, damping: 34 });

  useEffect(() => {
    const root = stepsRef.current;
    if (!root) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>("[data-step]"));
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.step));
        }
      },
      { rootMargin: "-48% 0px -48% 0px" },
    );
    for (const el of items) io.observe(el);
    return () => io.disconnect();
  }, []);

  const step = STEPS[active] ?? STEPS[0]!;
  const d = data[step.company];
  const sources = [...data.spacex.sources, ...data.anthropic.sources];

  return (
    <>
    <div className={styles.story}>
      <div className={styles.stage}>
        <div className={styles.stageHead}>
          <p className={styles.stageTitle}>
            <span className="label">{step.mode === "usd" ? "US dollars per share" : "Fraction of one public share"}</span>
            <span className={styles.stageCo}>{d.companyName}</span>
          </p>
          <p className={`mono ${styles.counter}`} aria-hidden="true">
            {String(active + 1).padStart(2, "0")} / {String(STEPS.length).padStart(2, "0")}
          </p>
        </div>
        <div className={styles.rail} aria-hidden="true">
          <motion.span style={{ scaleX: progress }} />
        </div>
        <Stage data={data} step={step} index={active} />
      </div>

      <ol className={styles.steps} ref={stepsRef}>
        {STEPS.map((s, i) => (
          <li key={s.id} data-step={i} className={i === active ? styles.on : undefined}>
            <div className={styles.card}>
              <p className={`mono ${styles.stepNo}`}>
                {String(i + 1).padStart(2, "0")}
                <span> {data[s.company].companyName}</span>
              </p>
              <h3 className="display">{s.title(data[s.company])}</h3>
              <p>{s.body(data[s.company])}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
    <SourceLine
      sources={sources}
      own="Fractions of par, monthly medians and the hedged range are our arithmetic on those prices."
    />
    </>
  );
}
