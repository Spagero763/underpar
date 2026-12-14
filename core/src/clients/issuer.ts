import { fetchJson } from '../http';
import type { CompanyKey, IssuerSchedule } from '../types';

interface PostIpoResponse {
  steps: { date: string; target: number }[];
  poolRatio: number | null;
  current: { sharePrice: number; tokenPrice: number; impliedDiscount: number } | null;
}

/**
 * The data behind the discount chart on the issuer's own company page.
 * It is not a documented API and can change or disappear; callers fall back to the snapshot.
 */
export async function issuerSchedule(company: CompanyKey, conversionCostPct: number, now = Date.now()): Promise<IssuerSchedule> {
  const res = await fetchJson<PostIpoResponse>(`https://prestocks.com/api/postipo/${company}`, {
    label: `PreStocks discount plan, ${company === 'anthropic' ? 'Anthropic' : 'SpaceX'}`,
    attribution: 'issuer',
    ttlMs: 30 * 60 * 1000,
  });
  return scheduleFromResponse(company, res.json, conversionCostPct, res.source, now);
}

export function scheduleFromResponse(
  company: CompanyKey,
  json: PostIpoResponse,
  conversionCostPct: number,
  source: IssuerSchedule['source'],
  now: number,
): IssuerSchedule {
  const steps = [...json.steps]
    .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.date) && Number.isFinite(s.target))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => ({ date: s.date, markDiscountPct: s.target }));
  if (steps.length === 0) throw new Error('issuer plan has no steps');
  const today = new Date(now).toISOString().slice(0, 10);
  const inForce = steps.filter((s) => s.date <= today).at(-1) ?? null;
  return {
    company,
    steps,
    markDiscountNowPct: inForce?.markDiscountPct ?? null,
    poolRatio: json.poolRatio ?? null,
    impliedDiscountPct: json.current?.impliedDiscount ?? null,
    sharePriceUsd: json.current?.sharePrice ?? null,
    tokenPriceUsd: json.current?.tokenPrice ?? null,
    conversionCostPct,
    zeroDate: steps.find((s) => s.markDiscountPct === 0)?.date ?? null,
    source,
  };
}
