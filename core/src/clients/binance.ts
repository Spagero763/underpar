import { fetchJson } from '../http';
import { summariseFunding } from '../math';
import type { FundingHistory } from '../types';

interface FundingRow {
  symbol: string;
  fundingTime: number;
  fundingRate: string;
}

/** Public endpoint, no key. Payments are every 8 hours on most contracts; the interval is measured, not assumed. */
export async function recentFunding(symbol: string, days = 20, now = Date.now()): Promise<FundingHistory> {
  // whole hours, so calls inside the same hour share one cached response
  const start = Math.floor(now / 3_600_000) * 3_600_000 - days * 86_400_000;
  const res = await fetchJson<FundingRow[]>(
    `https://fapi.binance.com/fapi/v1/fundingRate?symbol=${symbol}&startTime=${start}&limit=1000`,
    { label: `Binance futures fundingRate, ${symbol}`, attribution: 'binance', ttlMs: 60 * 60 * 1000 },
  );
  return summariseFunding(
    'Binance',
    symbol,
    res.json.map((r) => ({ t: r.fundingTime, rate: Number(r.fundingRate) })),
    res.source,
  );
}
