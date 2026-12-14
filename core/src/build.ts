import type { CandleFile, SeriesFile } from './files';
import { seriesToPrices } from './files';
import { PAIRS, SPLITS } from './registry';
import { buildReplay, type CandleSet, type ReplayInput } from './replay';
import type { CompanyKey, ListingReplay } from './types';

/** Fixed choices behind each replay, kept here so the snapshot script and the tests build the same thing. */
export const REPLAY_PLAN: Record<
  CompanyKey,
  {
    hedgeStarts: ReplayInput['hedgeStarts'];
    intraday: { from: string; to: string; lockedSet: string; publicSet: string } ;
    poolDaySet: string;
    poolDayOrientation: NonNullable<ReplayInput['poolDay']>['orientation'];
  }
> = {
  anthropic: {
    hedgeStarts: { from: '2026-11-20', to: '2026-11-30' },
    intraday: { from: '2026-11-18T12:00:00Z', to: '2026-11-21T00:00:00Z', lockedSet: 'anthropicLockedIntraday', publicSet: 'anthropicPublicIntraday' },
    poolDaySet: 'anthropicPoolDaily',
    poolDayOrientation: 'lockedRawPerPublic',
  },
  spacex: {
    hedgeStarts: { from: '2026-06-13', to: '2026-06-30' },
    intraday: { from: '2026-06-11T12:00:00Z', to: '2026-06-14T00:00:00Z', lockedSet: 'spacexLockedIntraday', publicSet: 'spacexPublicIntraday' },
    poolDaySet: 'spacexPoolDaily',
    poolDayOrientation: 'publicPerLockedRaw',
  },
};

export const INTRADAY_INTERVAL_MIN = 15;

export function replayFromFiles(company: CompanyKey, series: SeriesFile, candles: CandleFile): ListingReplay {
  const pair = PAIRS[company];
  const plan = REPLAY_PLAN[company];
  const s = (id: string) => {
    const e = series.series[id];
    if (!e) throw new Error(`series missing from snapshot: ${id}`);
    return e;
  };
  const set = (key: string): CandleSet => {
    const e = candles.sets[key];
    if (!e) throw new Error(`candle set missing from snapshot: ${key}`);
    return { pool: e.pool, name: e.name, dex: e.dex, candles: e.candles, source: e.source };
  };
  const locked = s(pair.locked.coingeckoId!);
  const xstock = s(pair.xstock.coingeckoId!);
  const backpack = pair.publicShare.coingeckoId ? s(pair.publicShare.coingeckoId) : null;
  const poolDay = candles.sets[plan.poolDaySet];
  return buildReplay({
    company,
    listingDate: pair.listingDate,
    split: SPLITS[company],
    locked: { prices: seriesToPrices(locked.points), source: locked.source },
    pub: { series: 'xstock', prices: seriesToPrices(xstock.points), source: xstock.source },
    alt: backpack ? { series: 'backpack', prices: seriesToPrices(backpack.points), source: backpack.source } : null,
    hedgeStarts: plan.hedgeStarts,
    intraday: {
      from: plan.intraday.from,
      to: plan.intraday.to,
      intervalMin: INTRADAY_INTERVAL_MIN,
      locked: set(plan.intraday.lockedSet),
      pub: set(plan.intraday.publicSet),
      publicDecimalsNote: `The public leg is the ${pair.publicShare.symbol} token, which first traded on-chain during the listing day, so it has no earlier candles.`,
    },
    poolDay: poolDay ? { candles: poolDay.candles, orientation: plan.poolDayOrientation, source: poolDay.source } : null,
    fetchedAt: series.builtAt,
  });
}
