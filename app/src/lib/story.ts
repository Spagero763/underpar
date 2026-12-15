import type { CompanyKey, IssuerSchedule, ListingReplay, MonthlyMedian, Pair, Source } from "@underpar/core/types";
import { planSteps, type PlanStep } from "./series";

const DAY = 86_400_000;

/** [unix ms, token USD per share-equivalent, share USD or null before the public token existed] */
export type StoryPoint = [number, number, number | null];

export interface StoryData {
  company: CompanyKey;
  companyName: string;
  ticker: string;
  tokenName: string;
  listingT: number;
  endT: number;
  points: StoryPoint[];
  monthly: MonthlyMedian[];
  plan: PlanStep[];
  planZeroDate: string;
  unlocks: { date: string; backingPct: number | null; status: "reported" | "expected" }[];
  conversionCostPct: number;
  /** last reading before the public token had a price */
  before: { date: string; tokenUsd: number } | null;
  first: { date: string; underPct: number; tokenUsd: number; shareUsd: number };
  second: { date: string; underPct: number; tokenUsd: number; shareUsd: number; tokenChangePct: number } | null;
  latest: { date: string; underPct: number };
  hedged: { minPts: number; medianPts: number; maxPts: number; starts: number; from: string; to: string; end: string } | null;
  sources: Source[];
}

export function storyData(replay: ListingReplay, pair: Pair, issuer: IssuerSchedule | null): StoryData {
  const two = replay.daily.filter((p) => p.publicUsd !== null && p.underParPct !== null);
  const firstTwo = two[0]!;
  const secondTwo = two[1] ?? null;
  const last = two[two.length - 1]!;
  const listingT = firstTwo.t;
  const pre = replay.daily.filter((p) => p.t < listingT);
  const before = pre[pre.length - 1] ?? null;
  const points: StoryPoint[] = replay.daily
    .filter((p) => p.t >= listingT - 75 * DAY)
    .map((p) => [p.t, p.lockedUsd, p.publicUsd]);
  const starts = replay.hedgedByStart;
  return {
    company: replay.company,
    companyName: pair.companyName,
    ticker: pair.ticker,
    tokenName: pair.locked.name,
    listingT,
    endT: last.t,
    points,
    monthly: replay.monthly,
    plan: planSteps(issuer),
    planZeroDate: pair.finalUnlockDate,
    unlocks: pair.unlocks.map((u) => ({ date: u.date, backingPct: u.backingPct, status: u.status })),
    conversionCostPct: pair.conversion.conversionCostPct ?? 0,
    before: before ? { date: before.date, tokenUsd: before.lockedUsd } : null,
    first: { date: firstTwo.date, underPct: firstTwo.underParPct!, tokenUsd: firstTwo.lockedUsd, shareUsd: firstTwo.publicUsd! },
    second: secondTwo
      ? {
          date: secondTwo.date,
          underPct: secondTwo.underParPct!,
          tokenUsd: secondTwo.lockedUsd,
          shareUsd: secondTwo.publicUsd!,
          tokenChangePct: (secondTwo.lockedUsd / firstTwo.lockedUsd - 1) * 100,
        }
      : null,
    latest: { date: last.date, underPct: last.underParPct! },
    hedged:
      replay.hedgedRange && starts.length > 0
        ? {
            ...replay.hedgedRange,
            from: starts[0]!.from,
            to: starts[starts.length - 1]!.from,
            end: starts[0]!.to,
          }
        : null,
    sources: replay.sources,
  };
}
