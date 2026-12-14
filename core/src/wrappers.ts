import type { MarketPrice } from './ledger';
import { median, round, wrapperSpread } from './math';
import type { OpenAiWrappers, Source, WrapperToken } from './types';

export interface WrapperFacts {
  coingeckoId: string;
  issuer: string;
  solanaMint: string | null;
  tradableOnSolana: boolean | null;
}

export const OPENAI_WRAPPER_FACTS: WrapperFacts[] = [
  { coingeckoId: 'openai-prestocks-2', issuer: 'PreStocks', solanaMint: 'PreweJYECqtQwBtpxHL171nL2K6umo692gTm7Q3rpgF', tradableOnSolana: true },
  { coingeckoId: 'openai-republic-pre-ipo', issuer: 'Republic', solanaMint: '8jo8yuaQj2t48rKKUy5V7txxVihDo1Ayb2HvuBwSisS3', tradableOnSolana: false },
  { coingeckoId: 'openai-tessera-pre-ipo', issuer: 'Tessera', solanaMint: 'oPAiAikWTaFj9RYoRFD35ccfwhnMcB3ThgBZRHSkjTZ', tradableOnSolana: true },
  { coingeckoId: 'openai-ondo-private-market-note', issuer: 'Ondo Finance', solanaMint: null, tradableOnSolana: null },
  { coingeckoId: 'openai-gate-pre-ipo', issuer: 'Gate', solanaMint: null, tradableOnSolana: null },
];

export const WRAPPER_MIN_COUNT = 3;

export const WRAPPER_UNIT_CAVEAT =
  'Each issuer defines its own unit of OpenAI exposure and none publishes a common share count, so part of the spread can be a difference in units and not only in price.';

/** Spread series from daily histories; current prices from a markets call when one is given. */
export function buildOpenAiWrappers(
  charts: Record<string, [number, number][]>,
  markets: MarketPrice[] | null,
  sources: Source[],
  series?: OpenAiWrappers['series'],
): OpenAiWrappers {
  const computed = series ?? wrapperSpread(charts, WRAPPER_MIN_COUNT).map((p) => ({
    ...p,
    minUsd: round(p.minUsd, 2),
    maxUsd: round(p.maxUsd, 2),
    spreadPct: round(p.spreadPct, 2),
  }));
  const wrappers: WrapperToken[] = OPENAI_WRAPPER_FACTS.map((f) => {
    const m = markets?.find((r) => r.id === f.coingeckoId);
    const lastChart = charts[f.coingeckoId]?.at(-1)?.[1] ?? null;
    return {
      coingeckoId: f.coingeckoId,
      name: m?.name ?? f.coingeckoId,
      issuer: f.issuer,
      priceUsd: m?.priceUsd ?? lastChart,
      volume24hUsd: m?.volume24hUsd ?? null,
      marketCapUsd: m?.marketCapUsd || null,
      solanaMint: f.solanaMint,
      tradableOnSolana: f.tradableOnSolana,
    };
  });
  const live = wrappers.map((w) => w.priceUsd).filter((p): p is number => p !== null && p > 0);
  return {
    wrappers,
    spreadNowPct: live.length >= 2 ? round((Math.max(...live) / Math.min(...live) - 1) * 100, 2) : null,
    medianSpreadPct: round(median(computed.map((p) => p.spreadPct)), 2),
    daysCounted: computed.length,
    minCount: WRAPPER_MIN_COUNT,
    series: computed,
    unitCaveat: WRAPPER_UNIT_CAVEAT,
    sources,
  };
}
