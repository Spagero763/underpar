import {
  buildDaily,
  hedgedResult,
  listingDayRows,
  median,
  monthlyMedians,
  round,
  underParFromPrices,
  underParPct,
  type SplitRule,
} from './math';
import type {
  Candle,
  CompanyKey,
  DailyPoint,
  HedgedResult,
  IntradayPoint,
  IntradaySeries,
  ListingReplay,
  PublicSeriesKey,
  Source,
} from './types';

export type RawCandle = [number, number, number, number, number, number];

export interface CandleSet {
  pool: string;
  name: string;
  dex: string;
  /** candles as GeckoTerminal returns them, newest first, USD per raw token */
  candles: RawCandle[];
  source: Source;
}

export interface ReplayInput {
  company: CompanyKey;
  listingDate: string;
  split: SplitRule;
  locked: { prices: [number, number][]; source: Source };
  pub: { series: PublicSeriesKey; prices: [number, number][]; source: Source };
  alt: { series: PublicSeriesKey; prices: [number, number][]; source: Source } | null;
  /** first and last start day for the hedged table */
  hedgeStarts: { from: string; to: string } | null;
  intraday: {
    from: string;
    to: string;
    intervalMin: number;
    locked: CandleSet;
    pub: CandleSet;
    publicDecimalsNote: string;
  } | null;
  /** day candles of the conversion pool priced in the other token */
  poolDay: {
    candles: RawCandle[];
    /** 'publicPerLockedRaw' when the candle is public shares per raw locked token, else the inverse */
    orientation: 'publicPerLockedRaw' | 'lockedRawPerPublic';
    source: Source;
  } | null;
  fetchedAt: string;
}

const splitDate = (s: SplitRule) => new Date(s.effectiveAt * 1000).toISOString().slice(0, 10);

function toCandles(raw: RawCandle[], fromSec: number, toSec: number, divisor: number): Candle[] {
  return raw
    .filter(([t]) => t >= fromSec && t < toSec)
    .sort((a, b) => a[0] - b[0])
    .map(([t, o, h, l, c, v]) => ({
      t,
      o: round(o / divisor, 4),
      h: round(h / divisor, 4),
      l: round(l / divisor, 4),
      c: round(c / divisor, 4),
      volumeUsd: round(v, 2),
    }));
}

export function buildIntraday(input: NonNullable<ReplayInput['intraday']>, split: SplitRule): IntradaySeries {
  const fromSec = Date.parse(input.from) / 1000;
  const toSec = Date.parse(input.to) / 1000;
  // every candle in the window is after the split, so one divisor holds
  const divisor = fromSec >= split.effectiveAt ? split.multiplier : 1;
  if (fromSec < split.effectiveAt && toSec > split.effectiveAt) {
    throw new RangeError('intraday window straddles the split');
  }
  const lockedCandles = toCandles(input.locked.candles, fromSec, toSec, divisor);
  const publicCandles = toCandles(input.pub.candles, fromSec, toSec, 1);
  const pubByT = new Map(publicCandles.map((c) => [c.t, c.c]));
  const lockedByT = new Map(lockedCandles.map((c) => [c.t, c.c]));
  const step = input.intervalMin * 60;
  const points: IntradayPoint[] = [];
  let lastLocked: number | null = null;
  let lastPublic: number | null = null;
  for (let t = fromSec; t < toSec; t += step) {
    lastLocked = lockedByT.get(t) ?? lastLocked;
    lastPublic = pubByT.get(t) ?? lastPublic;
    if (lastLocked === null) continue;
    points.push({
      t,
      lockedUsd: lastLocked,
      publicUsd: lastPublic,
      underParPct: lastPublic === null ? null : round(underParFromPrices(lastLocked, lastPublic), 3),
    });
  }
  return {
    intervalMin: input.intervalMin,
    from: input.from,
    to: input.to,
    lockedPool: { address: input.locked.pool, name: input.locked.name, dex: input.locked.dex },
    publicPool: { address: input.pub.pool, name: input.pub.name, dex: input.pub.dex },
    lockedCandles,
    publicCandles,
    points,
    note: `Pool trades in ${input.intervalMin}-minute candles. The locked token is divided by its multiplier of ${divisor} to give dollars per share-equivalent. A slot with no trade carries the last close forward. ${input.publicDecimalsNote}`,
    sources: [input.locked.source, input.pub.source],
  };
}

function roundDaily(d: DailyPoint): DailyPoint {
  return {
    ...d,
    lockedUsd: round(d.lockedUsd, 4),
    publicUsd: d.publicUsd === null ? null : round(d.publicUsd, 4),
    underParPct: d.underParPct === null ? null : round(d.underParPct, 3),
  };
}

const roundHedge = (h: HedgedResult): HedgedResult => ({
  ...h,
  lockedStartUsd: round(h.lockedStartUsd, 4),
  lockedEndUsd: round(h.lockedEndUsd, 4),
  publicStartUsd: round(h.publicStartUsd, 4),
  publicEndUsd: round(h.publicEndUsd, 4),
  lockedReturnPct: round(h.lockedReturnPct, 3),
  publicReturnPct: round(h.publicReturnPct, 3),
  hedgedPts: round(h.hedgedPts, 3),
  underParStartPct: round(h.underParStartPct, 3),
  underParEndPct: round(h.underParEndPct, 3),
});

export function buildReplay(input: ReplayInput): ListingReplay {
  const exact = buildDaily(input.locked.prices, input.pub.prices, input.split);
  const daily = exact.map(roundDaily);
  const twoSided = exact.filter((p) => p.underParPct !== null);
  const last = twoSided.at(-1);
  const monthly = monthlyMedians(exact).map((m) => ({
    ...m,
    medianUnderParPct: round(m.medianUnderParPct, 3),
    minUnderParPct: round(m.minUnderParPct, 3),
    maxUnderParPct: round(m.maxUnderParPct, 3),
  }));

  const dayBefore = new Date(Date.parse(`${input.listingDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const dayAfter = new Date(Date.parse(`${input.listingDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const twoAfter = new Date(Date.parse(`${input.listingDate}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
  const listingDays = listingDayRows(exact, dayBefore, twoAfter).map((r) => ({
    ...r,
    lockedUsd: round(r.lockedUsd, 4),
    publicUsd: r.publicUsd === null ? null : round(r.publicUsd, 4),
    underParPct: r.underParPct === null ? null : round(r.underParPct, 3),
    lockedChangePct: r.lockedChangePct === null ? null : round(r.lockedChangePct, 3),
  }));

  let hedgedByStart: HedgedResult[] = [];
  if (input.hedgeStarts && last) {
    const hs = input.hedgeStarts;
    hedgedByStart = twoSided
      .filter((p) => p.date >= hs.from && p.date <= hs.to)
      .map((p) => hedgedResult(exact, p.date, last.date, input.pub.series));
  }
  const pts = hedgedByStart.map((h) => h.hedgedPts);

  const poolDaily = (input.poolDay?.candles ?? [])
    .slice()
    .sort((a, b) => a[0] - b[0])
    .map(([t, , , , c]) => {
      const publicPerLockedRaw = input.poolDay!.orientation === 'publicPerLockedRaw' ? c : 1 / c;
      // pool candles on these days are all after the split
      const ratio = publicPerLockedRaw / input.split.multiplier;
      return { date: new Date(t * 1000).toISOString().slice(0, 10), ratioOfPar: round(ratio, 5), underParPct: round(underParPct(ratio), 3) };
    });

  const at = (date: string) => exact.find((p) => p.date === date);
  const listingPoint = at(input.listingDate);
  const afterPoint = at(dayAfter);
  const headline: Record<string, number | string> = {};
  if (listingPoint) {
    headline.lockedUsdListingDay = round(listingPoint.lockedUsd, 2);
    if (listingPoint.underParPct !== null) headline.underParListingDayPct = round(listingPoint.underParPct, 1);
  }
  const before = at(dayBefore);
  if (before) headline.lockedUsdDayBefore = round(before.lockedUsd, 2);
  if (afterPoint) {
    headline.lockedUsdDayAfter = round(afterPoint.lockedUsd, 2);
    if (afterPoint.underParPct !== null) headline.underParDayAfterPct = round(afterPoint.underParPct, 1);
    if (listingPoint) headline.lockedListingDayChangePct = round((afterPoint.lockedUsd / listingPoint.lockedUsd - 1) * 100, 1);
  }
  if (last) {
    headline.lastDate = last.date;
    headline.underParLastPct = round(last.underParPct!, 1);
  }

  const sources = [input.locked.source, input.pub.source];
  if (input.alt) sources.push(input.alt.source);
  if (input.poolDay) sources.push(input.poolDay.source);

  return {
    company: input.company,
    listingDate: input.listingDate,
    splitDate: splitDate(input.split),
    splitMultiplier: input.split.multiplier,
    sourceRestated: input.split.sourceRestated,
    publicSeries: input.pub.series,
    daily,
    altPublic: input.alt
      ? {
          series: input.alt.series,
          points: input.alt.prices
            .filter(([t]) => t % 86_400_000 === 0)
            .map(([t, v]) => ({ date: new Date(t).toISOString().slice(0, 10), usd: round(v, 4) })),
        }
      : null,
    monthly,
    listingDays,
    hedgedByStart: hedgedByStart.map(roundHedge),
    hedgedRange: pts.length
      ? { minPts: round(Math.min(...pts), 3), medianPts: round(median(pts), 3), maxPts: round(Math.max(...pts), 3), starts: pts.length }
      : null,
    poolDaily,
    intraday: input.intraday ? buildIntraday(input.intraday, input.split) : null,
    headline,
    sources,
    fetchedAt: input.fetchedAt,
  };
}
