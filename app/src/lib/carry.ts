import type { CompanyKey, HedgeTable, HolderChoiceInput, LadderDirection, Ledger, LedgerRow, OutcomeInput } from "@underpar/core/types";

export const SIZE_MIN = 100;
export const SIZE_MAX = 10_000;
export const SIZE_STOPS = 60;

/** Slider position to dollars: even steps in the logarithm, rounded to two significant figures. */
export function sizeAt(stop: number): number {
  const raw = SIZE_MIN * (SIZE_MAX / SIZE_MIN) ** (stop / SIZE_STOPS);
  const mag = 10 ** (Math.floor(Math.log10(raw)) - 1);
  return Math.round(raw / mag) * mag;
}

export function stopFor(sizeUsd: number): number {
  return Math.round((Math.log(sizeUsd / SIZE_MIN) / Math.log(SIZE_MAX / SIZE_MIN)) * SIZE_STOPS);
}

/**
 * Quoted price for a dollar size. Quotes exist at a few sizes only; between two of them the
 * price is joined in a straight line on the logarithm of size, and held flat outside them.
 */
export function quoteAt(row: LedgerRow, direction: LadderDirection, sizeUsd: number): number {
  const pts = row.ladder
    .filter((p) => p.direction === direction && p.usdValue !== null)
    .map((p) => ({ usd: p.usdValue as number, ratio: p.ratioOfPar }))
    .sort((a, b) => a.usd - b.usd);
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (!first || !last) return direction === "sell" ? row.gapNow.ratioOfPar : NaN;
  if (sizeUsd <= first.usd) return first.ratio;
  if (sizeUsd >= last.usd) return last.ratio;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (sizeUsd <= b.usd) {
      const t = (Math.log(sizeUsd) - Math.log(a.usd)) / (Math.log(b.usd) - Math.log(a.usd));
      return a.ratio + (b.ratio - a.ratio) * t;
    }
  }
  return last.ratio;
}

export function carryInput(
  ledger: Ledger,
  hedge: Record<CompanyKey, HedgeTable>,
  company: CompanyKey,
  sizeUsd: number,
  hedged: boolean,
  days?: number,
): OutcomeInput | null {
  const row = ledger.rows.find((r) => r.company === company);
  const spacex = ledger.rows.find((r) => r.company === "spacex");
  if (!row || !spacex) return null;
  const entry = quoteAt(row, "buy", sizeUsd);
  if (!(entry > 0)) return null;
  return {
    sizeUsd,
    entryRatioOfPar: entry,
    days: days ?? row.daysToFinalUnlock,
    hedged,
    shortFundingAnnualPct: hedge[company]?.fundingHistory?.annualisedPct ?? 0,
    conversionCostPct: row.pair.conversion.conversionCostPct ?? 0,
    exitTransferFeeBps: row.locked.transferFeeBpsNow,
    poolFeeBps: row.pool?.feeBps ?? 0,
    spacexPathExitRatio: quoteAt(spacex, "sell", sizeUsd),
    noConvergenceExitRatio: quoteAt(row, "sell", sizeUsd),
  };
}

export function daysTo(date: string | null, nowMs: number): number | null {
  if (!date) return null;
  return Math.max(0, Math.ceil((Date.parse(`${date}T00:00:00Z`) - nowMs) / 86_400_000));
}

/** The quote whose size is closest to the one asked for, as the core's own holder arithmetic picks it. */
function nearestQuote(row: LedgerRow, direction: LadderDirection, sizeUsd: number): number | null {
  const pts = row.ladder.filter((p) => p.direction === direction && p.usdValue !== null);
  if (pts.length === 0) return null;
  return pts.reduce((a, b) => (Math.abs((b.usdValue as number) - sizeUsd) < Math.abs((a.usdValue as number) - sizeUsd) ? b : a)).ratioOfPar;
}

export function holderInput(row: LedgerRow, shareEq: number, restAtFractionOfPar: number): HolderChoiceInput | null {
  const usd = row.prices.backpackUsdPerShare ?? row.prices.xstockUsdPerShare;
  if (usd === null || !(shareEq > 0)) return null;
  const sizeUsd = shareEq * usd;
  const sell = nearestQuote(row, "sell", sizeUsd);
  const buy = nearestQuote(row, "buy", sizeUsd);
  if (sell === null || buy === null) return null;
  return {
    shareEq,
    publicUsdPerShare: usd,
    sellNowRatioOfPar: sell,
    conversionCostPct: row.pair.conversion.conversionCostPct ?? 0,
    transferFeeBps: row.locked.transferFeeBpsNow,
    restAtFractionOfPar,
    poolBuyRatioOfPar: buy,
    daysToPlanEnd: row.daysToFinalUnlock,
    planEndDate: row.issuer?.zeroDate ?? row.pair.finalUnlockDate,
  };
}
