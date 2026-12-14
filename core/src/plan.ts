import { DAY_MS, dayMs, isoDay } from './math';
import type { CompanyKey, IssuerPlan, IssuerQuote, IssuerSchedule, Pair, PlanTrackPoint, PlanVsMarket, Source } from './types';

export function planVsMarket(
  company: CompanyKey,
  executableGapPct: number,
  poolGapPct: number | null,
  issuer: IssuerSchedule,
  today: string,
  sources: Source[],
): PlanVsMarket | null {
  const inForce = issuer.steps.filter((s) => s.date <= today).at(-1);
  if (!inForce) return null;
  const planGapPct = inForce.markDiscountPct + issuer.conversionCostPct;
  return {
    company,
    executableGapPct,
    poolGapPct,
    poolMinusPlanPts: poolGapPct === null ? null : poolGapPct - planGapPct,
    markDiscountPct: inForce.markDiscountPct,
    conversionCostPct: issuer.conversionCostPct,
    planGapPct,
    marketMinusPlanPts: executableGapPct - planGapPct,
    impliedDiscountPct: executableGapPct - issuer.conversionCostPct,
    nextStep: issuer.steps.find((s) => s.date > today) ?? null,
    zeroDate: issuer.zeroDate,
    sources,
  };
}

/**
 * The issuer's first published step is stamped with the read date, not the day it began.
 * Later steps sit on a fixed spacing counted from the listing date, so the start of the step in force follows from that.
 */
export function stepGrid(steps: { date: string }[], listingDate: string): { spacingDays: number | null; inForceSince: string | null } {
  const later = steps.slice(1).map((s) => dayMs(s.date));
  if (later.length < 2) return { spacingDays: null, inForceSince: null };
  const gaps = later.slice(1).map((t, i) => (t - later[i]!) / DAY_MS);
  const spacing = gaps[0]!;
  const regular = gaps.every((g) => g === spacing) && (later[0]! - dayMs(listingDate)) % (spacing * DAY_MS) === 0;
  if (!regular) return { spacingDays: null, inForceSince: null };
  return { spacingDays: spacing, inForceSince: isoDay(later[0]! - spacing * DAY_MS) };
}

/** One version of the published plan, from the first build that saw it to the last build that still did. */
export interface PlanReading {
  company: CompanyKey;
  readAt: string;
  lastSeenAt: string;
  steps: { date: string; markDiscountPct: number }[];
}

export interface MarkInterval {
  from: string;
  to: string;
  markDiscountPct: number;
}

/** The days on which the mark in force is known: from the inferred start of each reading's first step to the last day it was seen. */
export function markIntervals(readings: PlanReading[], listingDate: string): MarkInterval[] {
  const out: MarkInterval[] = [];
  for (const r of readings) {
    const since = stepGrid(r.steps, listingDate).inForceSince;
    const first = r.steps[0];
    if (since && first) out.push({ from: since, to: r.lastSeenAt.slice(0, 10), markDiscountPct: first.markDiscountPct });
  }
  return out;
}

export function planTrack(
  poolDaily: { date: string; underParPct: number }[],
  intervals: MarkInterval[],
  conversionCostPct: number,
): PlanTrackPoint[] {
  return poolDaily.map((p) => {
    const mark = intervals.filter((i) => p.date >= i.from && p.date <= i.to).at(-1)?.markDiscountPct ?? null;
    return {
      date: p.date,
      poolUnderParPct: p.underParPct,
      impliedDiscountPct: p.underParPct - conversionCostPct,
      markDiscountPct: mark,
      marketMinusPlanPts: mark === null ? null : p.underParPct - (mark + conversionCostPct),
    };
  });
}

export function trackSummary(track: PlanTrackPoint[]): IssuerPlan['trackSummary'] {
  const known = track.filter((p) => p.marketMinusPlanPts !== null);
  if (known.length === 0) return null;
  const pts = known.map((p) => p.marketMinusPlanPts!);
  return {
    days: known.length,
    narrowerThanPlan: pts.filter((v) => v < 0).length,
    widerThanPlan: pts.filter((v) => v > 0).length,
    from: known[0]!.date,
    to: known.at(-1)!.date,
    minPts: Math.min(...pts),
    maxPts: Math.max(...pts),
  };
}

export function buildIssuerPlan(
  pair: Pair,
  schedule: IssuerSchedule,
  poolDaily: { date: string; underParPct: number }[],
  quotes: IssuerQuote[],
  readings: PlanReading[],
): IssuerPlan {
  const grid = stepGrid(schedule.steps, pair.listingDate);
  const cost = schedule.conversionCostPct;
  const track = planTrack(poolDaily, markIntervals(readings.filter((r) => r.company === pair.company), pair.listingDate), cost);
  return {
    company: pair.company,
    page: pair.issuerPage,
    steps: schedule.steps,
    stepSpacingDays: grid.spacingDays,
    inForceSince: grid.inForceSince,
    unlockGroups: pair.unlocks,
    lastLockupEndDate: pair.lastLockupEndDate,
    lastLockupIsEstimate: pair.conversion.deadlineIsEstimate,
    zeroDate: schedule.zeroDate,
    conversionDeadline: pair.conversion.conversionDeadline,
    deadlineIsEstimate: pair.conversion.deadlineIsEstimate,
    conversionCostPct: cost,
    netRatioAtPlanEnd: 1 - cost / 100,
    quotes,
    track,
    trackSummary: trackSummary(track),
    sources: [schedule.source, ...pair.conversion.sources],
  };
}
