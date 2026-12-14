import type {
  DailyPoint,
  FundingHistory,
  HedgeCost,
  HedgedResult,
  HolderChoice,
  HolderChoiceInput,
  HolderChoices,
  LadderDirection,
  ListingDayRow,
  MonthlyMedian,
  Outcome,
  OutcomeInput,
  OutcomeSet,
  PublicSeriesKey,
  RoundTripCost,
  LadderSize,
  Source,
  TransferFeeTier,
  WrapperSpreadPoint,
} from './types';

export const DAY_MS = 86_400_000;

export interface MultiplierState {
  multiplier: number;
  newMultiplier: number;
  /** unix seconds */
  newMultiplierEffectiveAt: number;
}

/** Token-2022 ScaledUiAmount: the new multiplier applies from its effective timestamp onward. */
export function multiplierAt(m: MultiplierState, unixSeconds: number): number {
  return unixSeconds >= m.newMultiplierEffectiveAt ? m.newMultiplier : m.multiplier;
}

export function shareEqFromRaw(raw: bigint | string, decimals: number, multiplier: number): number {
  const r = typeof raw === 'bigint' ? raw : BigInt(raw);
  const unit = 10n ** BigInt(decimals);
  const whole = r / unit;
  const frac = r % unit;
  return (Number(whole) + Number(frac) / Number(unit)) * multiplier;
}

/** Rounds down to a whole base unit. */
export function rawFromShareEq(shareEq: number, decimals: number, multiplier: number): bigint {
  if (!(shareEq >= 0) || !(multiplier > 0)) throw new RangeError('shareEq and multiplier must be positive');
  return BigInt(Math.floor((shareEq / multiplier) * 10 ** decimals + 1e-6));
}

/** Token-2022 TransferFeeConfig: the newer tier applies once its epoch is reached. */
export function feeBpsAtEpoch(older: TransferFeeTier | null, newer: TransferFeeTier | null, epoch: number): number {
  if (newer && epoch >= newer.epoch) return newer.bps;
  return older?.bps ?? 0;
}

/** Fee withheld from a transfer of `amountRaw`, rounded up as the token program does. */
export function transferFeeRaw(amountRaw: bigint, bps: number, maximumFeeRaw?: bigint): bigint {
  if (bps === 0 || amountRaw === 0n) return 0n;
  const fee = (amountRaw * BigInt(bps) + 9_999n) / 10_000n;
  return maximumFeeRaw !== undefined && fee > maximumFeeRaw ? maximumFeeRaw : fee;
}

export function netOfTransferFeeRaw(amountRaw: bigint, bps: number): bigint {
  return amountRaw - transferFeeRaw(amountRaw, bps);
}

export function underParPct(ratioOfPar: number): number {
  return (1 - ratioOfPar) * 100;
}

export function underParFromPrices(lockedUsd: number, publicUsd: number): number {
  return (1 - lockedUsd / publicUsd) * 100;
}

export interface QuoteSide {
  decimals: number;
  multiplier: number;
}

export interface GapFromQuote {
  lockedShareEq: number;
  publicShares: number;
  ratioOfPar: number;
  underParPct: number;
}

/**
 * sell: locked token in, public share out. buy: public share in, locked token out.
 * ratioOfPar is always public shares per locked share-equivalent.
 */
export function gapFromQuote(
  direction: LadderDirection,
  inRaw: bigint | string,
  outRaw: bigint | string,
  locked: QuoteSide,
  pub: QuoteSide,
): GapFromQuote {
  const lockedRaw = direction === 'sell' ? inRaw : outRaw;
  const publicRaw = direction === 'sell' ? outRaw : inRaw;
  const lockedShareEq = shareEqFromRaw(lockedRaw, locked.decimals, locked.multiplier);
  const publicShares = shareEqFromRaw(publicRaw, pub.decimals, pub.multiplier);
  const ratioOfPar = publicShares / lockedShareEq;
  return { lockedShareEq, publicShares, ratioOfPar, underParPct: underParPct(ratioOfPar) };
}

export function median(values: number[]): number {
  if (values.length === 0) throw new RangeError('median of nothing');
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const dayMs = (date: string): number => Date.parse(`${date}T00:00:00Z`);

/** Keeps only the 00:00 UTC readings; CoinGecko appends one extra point stamped with the fetch time. */
export function midnightPoints(prices: [number, number][]): [number, number][] {
  return prices.filter(([t]) => t % DAY_MS === 0);
}

export interface SplitRule {
  /** unix seconds the multiplier took effect, from the mint */
  effectiveAt: number;
  multiplier: number;
  /** true when the source already divided its history by the multiplier */
  sourceRestated: boolean;
}

/**
 * Per-share daily series for a locked token against a public share series.
 * A reading taken before the split is in old tokens, so it is divided by the multiplier
 * unless the source already did that.
 */
export function buildDaily(
  locked: [number, number][],
  pub: [number, number][],
  split: SplitRule,
): DailyPoint[] {
  const pubByDay = new Map(midnightPoints(pub).map(([t, v]) => [t, v]));
  return midnightPoints(locked).map(([t, v]) => {
    const restated = !split.sourceRestated && t / 1000 < split.effectiveAt;
    const lockedUsd = restated ? v / split.multiplier : v;
    const publicUsd = pubByDay.get(t) ?? null;
    return {
      date: isoDay(t),
      t,
      lockedUsd,
      publicUsd,
      underParPct: publicUsd === null ? null : underParFromPrices(lockedUsd, publicUsd),
      restated,
    };
  });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function monthlyMedians(daily: DailyPoint[]): MonthlyMedian[] {
  const groups = new Map<string, number[]>();
  for (const p of daily) {
    if (p.underParPct === null) continue;
    const key = p.date.slice(0, 7);
    const g = groups.get(key);
    if (g) g.push(p.underParPct);
    else groups.set(key, [p.underParPct]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      label: `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`,
      days: v.length,
      medianUnderParPct: median(v),
      minUnderParPct: Math.min(...v),
      maxUnderParPct: Math.max(...v),
    }));
}

export function formatDay(date: string): string {
  const [y, m, d] = date.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

export function listingDayRows(daily: DailyPoint[], from: string, to: string): ListingDayRow[] {
  const rows: ListingDayRow[] = [];
  for (let i = 0; i < daily.length; i++) {
    const p = daily[i]!;
    if (p.date < from || p.date > to) continue;
    const prev = daily[i - 1];
    rows.push({
      date: p.date,
      label: formatDay(p.date),
      lockedUsd: p.lockedUsd,
      publicUsd: p.publicUsd,
      underParPct: p.underParPct,
      lockedChangePct: prev ? (p.lockedUsd / prev.lockedUsd - 1) * 100 : null,
    });
  }
  return rows;
}

/** Long the locked token, short the same dollars of public share, held without rebalancing. */
export function hedgedResult(daily: DailyPoint[], from: string, to: string, series: PublicSeriesKey): HedgedResult {
  const a = daily.find((p) => p.date === from);
  const b = daily.find((p) => p.date === to);
  if (!a || !b || a.publicUsd === null || b.publicUsd === null) {
    throw new RangeError(`no two-sided reading on ${!a || a.publicUsd === null ? from : to}`);
  }
  const lockedReturnPct = (b.lockedUsd / a.lockedUsd - 1) * 100;
  const publicReturnPct = (b.publicUsd / a.publicUsd - 1) * 100;
  return {
    from,
    to,
    days: Math.round((b.t - a.t) / DAY_MS),
    lockedStartUsd: a.lockedUsd,
    lockedEndUsd: b.lockedUsd,
    publicStartUsd: a.publicUsd,
    publicEndUsd: b.publicUsd,
    lockedReturnPct,
    publicReturnPct,
    hedgedPts: lockedReturnPct - publicReturnPct,
    underParStartPct: a.underParPct!,
    underParEndPct: b.underParPct!,
    publicSeries: series,
  };
}

/** Whole days from `now` to 00:00 UTC of `date`, never negative. */
export function daysUntil(date: string, nowMs: number): number {
  return Math.max(0, Math.ceil((dayMs(date) - nowMs) / DAY_MS));
}

function outcome(
  key: Outcome['key'],
  label: string,
  netExitRatioOfPar: number,
  exitCostPct: number,
  input: OutcomeInput,
  assumptions: string[],
): Outcome {
  const exitRatioOfPar = netExitRatioOfPar / (1 - exitCostPct / 100);
  const growth = exitRatioOfPar / input.entryRatioOfPar;
  const grossPts = (growth - 1) * 100;
  const exitFeePts = growth * exitCostPct;
  const fundingPts = input.hedged ? (input.shortFundingAnnualPct * input.days) / 365 : 0;
  const netPts = grossPts - exitFeePts + fundingPts;
  return {
    key,
    label,
    exitRatioOfPar,
    exitCostPct,
    netExitRatioOfPar,
    grossPts,
    exitFeePts,
    fundingPts,
    netPts,
    netUsd: (input.sizeUsd * netPts) / 100,
    netAnnualPct: input.days > 0 ? (netPts * 365) / input.days : 0,
    assumptions,
  };
}

/** Cost of selling into the pool, percent: the transfer fee on the way in, then the pool fee. */
export function poolExitCostPct(transferFeeBps: number, poolFeeBps: number): number {
  return (1 - (1 - transferFeeBps / 10_000) * (1 - poolFeeBps / 10_000)) * 100;
}

/**
 * Three ways the position can end, measured in public shares so the share price itself drops out.
 * The entry ratio already includes the transfer fee and pool fee paid on the way in.
 */
export function outcomes(input: OutcomeInput, funding: FundingHistory[] = []): OutcomeSet {
  if (!(input.entryRatioOfPar > 0)) throw new RangeError('entry ratio must be positive');
  const saleCost = poolExitCostPct(input.exitTransferFeeBps, input.poolFeeBps);
  const common = [
    input.hedged
      ? 'Short the same dollars of the public share for the whole period; funding is taken at the stated yearly rate.'
      : 'No hedge: this is the result against the public share, and the holder also carries the share price itself.',
    'The dollar figure assumes the public share price is unchanged at the end.',
  ];
  const list = [
      outcome('par', 'The plan holds', 1 - input.conversionCostPct / 100, input.conversionCostPct, input, [
        'One share-equivalent converts into one public share, as the issuer states, before fees.',
        `The issuer states that converting costs ${input.conversionCostPct}%, transfer fee and pool fee included.`,
        'The date is the issuer\'s estimate, and it says the plan can change.',
        ...common,
      ]),
      outcome('spacexPath', 'Ends where SpaceX stands today', input.spacexPathExitRatio, saleCost, input, [
        'On the planned date the token sells for the fraction of par that SpaceX PreStocks sells for now, about six months after its listing.',
        'Exit is a sale into the conversion pool; the transfer fee and pool fee come off the amount sold.',
        ...common,
      ]),
      outcome('noConvergence', 'Gap does not close', input.noConvergenceExitRatio, saleCost, input, [
        'On the planned date the token still sells for the fraction of par quoted today.',
        'Exit is a sale into the conversion pool; the transfer fee and pool fee come off the amount sold.',
        ...common,
      ]),
  ];
  const plan = list[0]!;
  const unhedgedPts = plan.grossPts - plan.exitFeePts;
  const hedgeCosts: HedgeCost[] = funding.map((f) => {
    const fundingPts = (f.annualisedPct * input.days) / 365;
    const netPts = unhedgedPts + fundingPts;
    return {
      venue: f.venue,
      coin: f.coin,
      shortFundingAnnualPct: f.annualisedPct,
      fundingPts,
      netPts,
      netAnnualPct: input.days > 0 ? (netPts * 365) / input.days : 0,
      measuredHours: f.hours,
      source: f.source,
    };
  });
  return { input, outcomes: list, hedgeCosts };
}

/**
 * What a holder keeps under each way out, in public shares per share-equivalent held.
 * A resting order loses the transfer fee once, on the way into escrow, and no pool fee.
 */
export function holderChoices(input: HolderChoiceInput): HolderChoices {
  if (!(input.restAtFractionOfPar > 0)) throw new RangeError('order price must be positive');
  const keepTransfer = 1 - input.transferFeeBps / 10_000;
  const takerCost = input.restAtFractionOfPar / keepTransfer;
  const fillableNow = input.poolBuyRatioOfPar > takerCost;
  const sellNowUsd = input.shareEq * input.sellNowRatioOfPar * input.publicUsdPerShare;
  const choice = (key: HolderChoice['key'], label: string, net: number, waitDays: number | null, conditions: string[]): HolderChoice => {
    const netShares = input.shareEq * net;
    const netUsd = netShares * input.publicUsdPerShare;
    return { key, label, netRatioOfPar: net, netShares, netUsd, vsSellNowUsd: netUsd - sellNowUsd, costOfParPct: (1 - net) * 100, waitDays, conditions };
  };
  return {
    input,
    choices: [
      choice('sellNow', 'Sell now', input.sellNowRatioOfPar, 0, [
        'A sale into the conversion pool at the quoted price, transfer fee and pool fee already taken.',
      ]),
      choice('restOrder', `Rest an order at ${(input.restAtFractionOfPar * 100).toFixed(1)}% of par`, input.restAtFractionOfPar * keepTransfer, null, [
        'The transfer fee is taken once, when the tokens move into escrow. There is no pool fee and no venue fee.',
        fillableNow
          ? 'The pool charges a buyer more than this order does today, so it can be taken now.'
          : `Nobody takes it until the pool charges a buyer more than ${takerCost.toFixed(4)} public shares per share-equivalent. Today it charges ${input.poolBuyRatioOfPar.toFixed(4)}.`,
        'Until it fills, the holder still holds the token and can cancel.',
      ]),
      choice('convertAtPlanEnd', 'Wait for the plan to end, then convert', 1 - input.conversionCostPct / 100, input.daysToPlanEnd, [
        `The issuer states that converting costs ${input.conversionCostPct}%, transfer fee and pool fee included.`,
        input.planEndDate
          ? `The plan reaches a 0% mark discount on ${formatDay(input.planEndDate)}. The issuer calls the plan an estimate that can change.`
          : 'The issuer has published no end date.',
        'The dollar figure assumes the public share price is unchanged on that date.',
      ]),
    ],
    restOrderTakerCostRatio: takerCost,
    restOrderFillableNow: fillableNow,
  };
}

export function summariseFunding(
  venue: string,
  coin: string,
  rows: { t: number; rate: number }[],
  source: Source,
): FundingHistory {
  if (rows.length === 0) throw new RangeError('no funding rows');
  const sorted = [...rows].sort((a, b) => a.t - b.t);
  const gaps = sorted.slice(1).map((r, i) => (r.t - sorted[i]!.t) / 3_600_000);
  // venues pay on a fixed clock; the median gap is that clock even if a row is missing
  const intervalHours = gaps.length ? Math.max(1, Math.round(median(gaps))) : 1;
  const meanHourlyPct = (sorted.reduce((s, r) => s + r.rate, 0) / sorted.length / intervalHours) * 100;
  return {
    venue,
    coin,
    from: new Date(sorted[0]!.t).toISOString(),
    to: new Date(sorted[sorted.length - 1]!.t).toISOString(),
    hours: sorted.length * intervalHours,
    periods: sorted.length,
    intervalHours,
    meanHourlyPct,
    annualisedPct: meanHourlyPct * 24 * 365,
    source,
  };
}

/**
 * Buy then sell straight back. Both ratios are public shares per share-equivalent as quoted.
 * poolFeeBps is the pool's swap fee per leg when known.
 */
export function roundTrip(
  size: LadderSize,
  startShares: number,
  buyRatioOfPar: number,
  sellRatioOfPar: number,
  transferFeeBps: number,
  poolFeeBps: number | null,
): RoundTripCost {
  const endShares = (startShares / buyRatioOfPar) * sellRatioOfPar;
  const costPct = (1 - endShares / startShares) * 100;
  const transferFeePct = (1 - (1 - transferFeeBps / 10_000) ** 2) * 100;
  const poolFeePct = poolFeeBps === null ? null : (1 - (1 - poolFeeBps / 10_000) ** 2) * 100;
  return {
    size,
    startShares,
    endShares,
    costPct,
    transferFeePct,
    poolFeePct,
    impactPct: poolFeePct === null ? null : costPct - transferFeePct - poolFeePct,
  };
}

/** Day-by-day dearest against cheapest wrapper of the same company. */
export function wrapperSpread(seriesById: Record<string, [number, number][]>, minCount: number): WrapperSpreadPoint[] {
  const byDay = new Map<number, number[]>();
  for (const prices of Object.values(seriesById)) {
    for (const [t, v] of midnightPoints(prices)) {
      if (!(v > 0)) continue;
      const g = byDay.get(t);
      if (g) g.push(v);
      else byDay.set(t, [v]);
    }
  }
  return [...byDay.entries()]
    .filter(([, v]) => v.length >= minCount)
    .sort(([a], [b]) => a - b)
    .map(([t, v]) => {
      const minUsd = Math.min(...v);
      const maxUsd = Math.max(...v);
      return { date: isoDay(t), minUsd, maxUsd, spreadPct: (maxUsd / minUsd - 1) * 100, count: v.length };
    });
}

export const round = (v: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
};
