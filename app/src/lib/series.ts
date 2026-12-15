import type { CompanyKey, IssuerSchedule, ListingReplay } from "@underpar/core/types";

/** [unix ms, fraction of par, token USD per share-equivalent, share USD] */
export type RatioPoint = [number, number, number, number];

export interface RatioSeries {
  company: CompanyKey;
  listingDate: string;
  points: RatioPoint[];
  /** true when the first days are drawn from pool candles instead of daily readings */
  intraday: boolean;
}

export function ratioSeries(replay: ListingReplay): RatioSeries {
  const daily: RatioPoint[] = [];
  for (const p of replay.daily) {
    if (p.underParPct === null || p.publicUsd === null) continue;
    daily.push([p.t, 1 - p.underParPct / 100, p.lockedUsd, p.publicUsd]);
  }
  const fine: RatioPoint[] = [];
  for (const p of replay.intraday?.points ?? []) {
    if (p.underParPct === null || p.lockedUsd === null || p.publicUsd === null) continue;
    fine.push([p.t * 1000, 1 - p.underParPct / 100, p.lockedUsd, p.publicUsd]);
  }
  if (fine.length < 8) return { company: replay.company, listingDate: replay.listingDate, points: daily, intraday: false };
  const from = fine[0]![0];
  const to = fine[fine.length - 1]![0];
  const points = [...daily.filter((p) => p[0] < from), ...fine, ...daily.filter((p) => p[0] > to)];
  return { company: replay.company, listingDate: replay.listingDate, points, intraday: true };
}

export interface PlanStep {
  t: number;
  /** fraction of par a holder nets if they convert at the plan price: 1 - (mark discount + cost) / 100 */
  net: number;
  markDiscountPct: number;
}

export function planSteps(issuer: IssuerSchedule | null): PlanStep[] {
  if (!issuer) return [];
  return issuer.steps
    .map((s) => ({
      t: Date.parse(`${s.date}T00:00:00Z`),
      net: 1 - (s.markDiscountPct + issuer.conversionCostPct) / 100,
      markDiscountPct: s.markDiscountPct,
    }))
    .sort((a, b) => a.t - b.t);
}

export function planAt(steps: PlanStep[], t: number): PlanStep | null {
  let hit: PlanStep | null = null;
  for (const s of steps) {
    if (s.t <= t) hit = s;
  }
  return hit;
}
