import type { DerivativeTicker } from './clients/coingecko';
import { PAIRS, SOLANA_PERP_VENUES } from './registry';
import type { CompanyKey, FundingHistory, HedgeTable, HedgeVenue, Source } from './types';

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : (v as number | null | undefined);
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

export function buildHedgeTable(
  company: CompanyKey,
  tickers: DerivativeTicker[],
  sources: Source[],
  funding: FundingHistory[],
): HedgeTable {
  const rwaId = PAIRS[company].rwaId;
  const venues: HedgeVenue[] = tickers
    .filter((t) => t.rwa_id === rwaId && t.contract_type === 'perpetual' && !t.expired_at)
    .map((t) => ({
      company,
      market: t.market,
      exchangeId: t.exchange_id,
      symbol: t.symbol,
      isSolana: SOLANA_PERP_VENUES.includes(t.exchange_id),
      priceUsd: num(t.price),
      indexUsd: num(t.index),
      basisPct: num(t.basis),
      spreadPct: num(t.spread),
      fundingRatePct: num(t.funding_rate),
      openInterestUsd: num(t.open_interest),
      volume24hUsd: num(t.volume_24h),
      lastTradedAt: t.last_traded_at ? new Date(t.last_traded_at * 1000).toISOString() : null,
    }))
    .sort((a, b) => Number(b.isSolana) - Number(a.isSolana) || (b.openInterestUsd ?? 0) - (a.openInterestUsd ?? 0));
  const oi = (v: HedgeVenue[]) => v.reduce((s, x) => s + (x.openInterestUsd ?? 0), 0);
  return {
    company,
    venues,
    venueCount: venues.length,
    totalOpenInterestUsd: oi(venues),
    solanaOpenInterestUsd: oi(venues.filter((v) => v.isSolana)),
    fundingHistory: funding.find((f) => f.venue === 'Hyperliquid') ?? null,
    fundingByVenue: funding,
    sources: [...sources, ...funding.map((f) => f.source)],
  };
}
