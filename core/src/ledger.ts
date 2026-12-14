import type { JupiterQuote } from './clients/jupiter';
import { daysUntil, gapFromQuote, isoDay, roundTrip, underParPct } from './math';
import { planVsMarket } from './plan';
import type {
  CompanyKey,
  CompanyTotals,
  IssuerPowers,
  IssuerSchedule,
  LadderDirection,
  LadderPoint,
  LadderSize,
  Ledger,
  LedgerRow,
  MintTerms,
  Pair,
  PerSharePrices,
  PoolStats,
  RoundTripCost,
  Source,
} from './types';

export const LADDER_SIZES: LadderSize[] = ['oneShareEq', 'usd100', 'usd1000', 'usd10000'];
export const SIZE_USD: Record<Exclude<LadderSize, 'oneShareEq'>, number> = { usd100: 100, usd1000: 1000, usd10000: 10000 };

export function issuerPowers(m: MintTerms): IssuerPowers {
  const keys = [m.permanentDelegate, m.freezeAuthority, m.mintAuthority, m.transferFeeAuthority, m.pauseAuthority, m.multiplierAuthority];
  const first = keys[0];
  return {
    canPause: m.pausable && m.pauseAuthority !== null,
    canFreeze: m.freezeAuthority !== null,
    canSeize: m.permanentDelegate !== null,
    canChangeFee: m.transferFeeAuthority !== null,
    canMint: m.mintAuthority !== null,
    canChangeMultiplier: m.multiplierAuthority !== null,
    singleAuthority: first && keys.every((k) => k === first) ? first : null,
  };
}

export function ladderPoint(
  size: LadderSize,
  direction: LadderDirection,
  q: JupiterQuote,
  source: Source,
  locked: MintTerms,
  pub: MintTerms,
  conversionPool: string,
): LadderPoint {
  const g = gapFromQuote(
    direction,
    q.inAmount,
    q.outAmount,
    { decimals: locked.decimals, multiplier: locked.multiplierNow },
    { decimals: pub.decimals, multiplier: pub.multiplierNow },
  );
  return {
    size,
    direction,
    inMint: q.inputMint,
    outMint: q.outputMint,
    inRaw: q.inAmount,
    outRaw: q.outAmount,
    lockedShareEq: g.lockedShareEq,
    publicShares: g.publicShares,
    ratioOfPar: g.ratioOfPar,
    underParPct: g.underParPct,
    priceImpactPct: Number(q.priceImpactPct) * 100,
    costVsSpotPct: null,
    impactPct: null,
    usdValue: q.swapUsdValue ? Number(q.swapUsdValue) : null,
    routeLabels: q.routePlan.map((s) => s.swapInfo.label),
    singlePool: q.routePlan.length === 1 && q.routePlan[0]!.swapInfo.ammKey === conversionPool,
    slot: q.contextSlot ?? null,
    source,
  };
}

export function roundTrips(ladder: LadderPoint[], transferFeeBps: number, poolFeeBps: number | null): RoundTripCost[] {
  const out: RoundTripCost[] = [];
  for (const size of LADDER_SIZES) {
    const buy = ladder.find((p) => p.size === size && p.direction === 'buy');
    const sell = ladder.find((p) => p.size === size && p.direction === 'sell');
    if (buy && sell) out.push(roundTrip(size, buy.publicShares, buy.ratioOfPar, sell.ratioOfPar, transferFeeBps, poolFeeBps));
  }
  return out;
}

/** Splits a quote's distance from the pool price into fees and what the size itself cost. */
export function withCost(p: LadderPoint, spot: number | null, transferFeeBps: number, poolFeeBps: number | null): LadderPoint {
  if (spot === null) return p;
  const keep = (1 - transferFeeBps / 10_000) * (1 - (poolFeeBps ?? 0) / 10_000);
  const cost = p.direction === 'sell' ? (1 - p.ratioOfPar / spot) * 100 : (p.ratioOfPar / spot - 1) * 100;
  const fees = p.direction === 'sell' ? (1 - keep) * 100 : (1 / keep - 1) * 100;
  return { ...p, costVsSpotPct: cost, impactPct: poolFeeBps === null ? null : cost - fees };
}

/** Slow-moving half of a ledger row: mint terms, CoinGecko figures, pool statistics, the issuer's plan. */
export interface LedgerBaseRow {
  company: CompanyKey;
  pair: Pair;
  locked: MintTerms;
  publicShare: MintTerms;
  pool: Omit<PoolStats, 'feeBps' | 'spotRatioOfPar'>;
  prices: PerSharePrices;
  holderAccounts: number | null;
  company_totals: CompanyTotals;
  issuer: IssuerSchedule | null;
  sources: Source[];
}

export interface MarketPrice {
  id: string;
  name: string;
  priceUsd: number | null;
  volume24hUsd: number | null;
  marketCapUsd: number | null;
}

export interface LedgerBase {
  epoch: number;
  rows: LedgerBaseRow[];
  /** the one CoinGecko markets call behind the row prices; it also carries the OpenAI wrappers */
  market: { prices: MarketPrice[]; source: Source } | null;
}

/** Fast-moving half: Jupiter quotes and the pool account. */
export interface LadderRow {
  company: CompanyKey;
  ladder: LadderPoint[];
  poolFeeBps: number | null;
  spotRatioOfPar: number | null;
  sources: Source[];
}

export interface Ladders {
  rows: LadderRow[];
}

export function composeLedger(base: LedgerBase, ladders: Ladders, nowMs: number): Ledger {
  const rows: LedgerRow[] = base.rows.map((b) => {
    const l = ladders.rows.find((r) => r.company === b.company);
    const spot = l?.spotRatioOfPar ?? null;
    const poolFeeBps = l?.poolFeeBps ?? null;
    const ladder = (l?.ladder ?? []).map((p) => withCost(p, spot, b.locked.transferFeeBpsNow, poolFeeBps));
    const one = ladder.find((p) => p.size === 'oneShareEq' && p.direction === 'sell');
    if (!one) throw new Error(`no sell quote for ${b.company}`);
    const perShare = b.prices.lockedUsdPerShare;
    const poolNet = spot === null ? null : spot * (1 - b.locked.transferFeeBpsNow / 10_000) * (1 - (poolFeeBps ?? 0) / 10_000);
    const poolGap = poolNet === null ? null : { ratioOfPar: poolNet, underParPct: underParPct(poolNet) };
    return {
      company: b.company,
      pair: b.pair,
      locked: b.locked,
      publicShare: b.publicShare,
      issuerPowers: issuerPowers(b.locked),
      gapNow: { ratioOfPar: one.ratioOfPar, underParPct: one.underParPct, source: one.source },
      poolGap,
      daysToFinalUnlock: daysUntil(b.issuer?.zeroDate ?? b.pair.finalUnlockDate, nowMs),
      ladder,
      pool: { ...b.pool, feeBps: l?.poolFeeBps ?? null, spotRatioOfPar: l?.spotRatioOfPar ?? null },
      prices: b.prices,
      lockedCapUsd: perShare === null ? null : b.locked.supplyShareEq * perShare,
      holderAccounts: b.holderAccounts,
      company_totals: b.company_totals,
      roundTrip: roundTrips(ladder, b.locked.transferFeeBpsNow, l?.poolFeeBps ?? null),
      issuer: b.issuer,
      planVsMarket: b.issuer ? planVsMarket(b.company, one.underParPct, poolGap?.underParPct ?? null, b.issuer, isoDay(nowMs), [one.source, b.issuer.source]) : null,
      sources: [...b.sources, ...(l?.sources ?? [])],
    };
  });
  return { rows, epoch: base.epoch };
}
