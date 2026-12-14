import { fetchJson } from '../http';
import type { FundingHistory, Source } from '../types';
import { summariseFunding } from '../math';

const HL = 'https://api.hyperliquid.xyz/info';

export interface HlFundingRow {
  coin: string;
  fundingRate: string;
  premium: string;
  time: number;
}

/** One call returns at most 500 hourly rows starting at startMs. */
export async function fundingHistory(coin: string, startMs: number): Promise<{ rows: HlFundingRow[]; source: Source }> {
  const res = await fetchJson<HlFundingRow[]>(HL, {
    label: `Hyperliquid fundingHistory, ${coin}`,
    attribution: 'hyperliquid',
    method: 'POST',
    body: { type: 'fundingHistory', coin, startTime: startMs },
    ttlMs: 60 * 60 * 1000,
  });
  return { rows: res.json, source: res.source };
}

export async function recentFunding(coin: string, days = 20, now = Date.now()): Promise<FundingHistory> {
  // whole hours, so calls inside the same hour share one cached response
  const { rows, source } = await fundingHistory(coin, Math.floor(now / 3_600_000) * 3_600_000 - days * 86_400_000);
  return summariseFunding('Hyperliquid', coin, rows.map((r) => ({ t: r.time, rate: Number(r.fundingRate) })), source);
}
