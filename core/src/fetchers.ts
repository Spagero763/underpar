import * as cg from './clients/coingecko';
import * as binance from './clients/binance';
import { recentFunding } from './clients/hyperliquid';
import { issuerSchedule } from './clients/issuer';
import * as jup from './clients/jupiter';
import { readClmmPools, spotRatioOfPar } from './clients/raydium';
import * as sol from './clients/solana';
import { buildHedgeTable } from './hedge';
import { ladderPoint, SIZE_USD, type LadderRow, type Ladders, type LedgerBaseRow, type MarketPrice } from './ledger';
import { gapFromQuote, rawFromShareEq, shareEqFromRaw, underParFromPrices } from './math';
import { COMPANIES, OPENAI_WRAPPER_IDS, PAIRS } from './registry';
import type {
  CompanyKey,
  CompanyTotals,
  FeeNettingCheck,
  FundingHistory,
  HedgeTable,
  IssuerSchedule,
  LadderPoint,
  MintTerms,
  PerSharePrices,
  PoolStats,
  RefusalCheck,
  Source,
  WalletCheck,
  WalletHolding,
} from './types';

export const PRICE_IDS = [
  ...COMPANIES.flatMap((c) => [PAIRS[c].locked.coingeckoId, PAIRS[c].xstock.coingeckoId, PAIRS[c].publicShare.coingeckoId]),
  ...OPENAI_WRAPPER_IDS,
].filter((id): id is string => id !== null);

/** Hyperliquid coin for each company's perpetual on its largest builder market. */
export const HL_COIN: Record<CompanyKey, string> = { anthropic: 'xyz:ANT', spacex: 'xyz:SPCX' };
export const BINANCE_SYMBOL: Record<CompanyKey, string> = { anthropic: 'ANTUSDT', spacex: 'SPCXUSDT' };

export async function fetchMints(): Promise<Record<CompanyKey, { locked: MintTerms; publicShare: MintTerms }>> {
  const order = COMPANIES.flatMap((c) => [PAIRS[c].locked.mint, PAIRS[c].publicShare.mint]);
  const terms = await sol.readMints(order);
  const by = new Map(terms.map((t) => [t.mint, t]));
  const out = {} as Record<CompanyKey, { locked: MintTerms; publicShare: MintTerms }>;
  for (const c of COMPANIES) {
    out[c] = { locked: by.get(PAIRS[c].locked.mint)!, publicShare: by.get(PAIRS[c].publicShare.mint)! };
  }
  return out;
}

export async function fetchMarketRows(): Promise<{ rows: cg.MarketRow[]; source: Source }> {
  const res = await cg.marketsByIds(PRICE_IDS);
  return { rows: res.json, source: res.source };
}

export const marketPrices = (rows: cg.MarketRow[]): MarketPrice[] =>
  rows.map((r) => ({ id: r.id, name: r.name, priceUsd: r.current_price, volume24hUsd: r.total_volume, marketCapUsd: r.market_cap }));

export function pricesFromRows(company: CompanyKey, rows: cg.MarketRow[], source: Source): PerSharePrices {
  const p = PAIRS[company];
  const price = (id: string | null) => (id ? (rows.find((r) => r.id === id)?.current_price ?? null) : null);
  const locked = price(p.locked.coingeckoId);
  const xstock = price(p.xstock.coingeckoId);
  return {
    lockedUsdPerShare: locked,
    backpackUsdPerShare: price(p.publicShare.coingeckoId),
    xstockUsdPerShare: xstock,
    underParPct: locked !== null && xstock !== null ? underParFromPrices(locked, xstock) : null,
    against: 'xstock',
    lastUpdated: rows.find((r) => r.id === p.locked.coingeckoId)?.last_updated ?? null,
    source,
  };
}

export async function fetchCompanyTotals(company: CompanyKey): Promise<CompanyTotals> {
  const id = PAIRS[company].rwaId;
  const res = await cg.rwa(id);
  return {
    rwaId: id,
    tokenizedCapUsd: res.json.tokenized_market_data?.market_cap ?? null,
    tokenizedVolume24hUsd: res.json.tokenized_market_data?.total_volume ?? null,
    perpOpenInterestUsd: res.json.perps_market_data?.open_interest_24h ?? null,
    perpVolume24hUsd: res.json.perps_market_data?.volume_24h ?? null,
    source: res.source,
  };
}

export type PoolBase = Omit<PoolStats, 'feeBps' | 'spotRatioOfPar'>;

export async function fetchPoolStats(): Promise<Record<CompanyKey, PoolBase>> {
  const res = await cg.onchainPoolsMulti(COMPANIES.map((c) => PAIRS[c].conversionPool.address));
  const out = {} as Record<CompanyKey, PoolBase>;
  for (const c of COMPANIES) {
    const address = PAIRS[c].conversionPool.address;
    const pool = res.json.data.find((d) => d.attributes.address === address);
    if (!pool) throw new Error(`pool not returned: ${address}`);
    const a = pool.attributes;
    const tx = a.transactions.h24;
    out[c] = {
      address,
      dex: PAIRS[c].conversionPool.dex,
      name: a.name,
      reserveUsd: Number(a.reserve_in_usd),
      volume24hUsd: Number(a.volume_usd.h24),
      trades24h: tx.buys + tx.sells,
      traders24h: tx.unique_traders ?? null,
      createdAt: a.pool_created_at,
      source: res.source,
    };
  }
  return out;
}

export async function fetchHolderCount(company: CompanyKey): Promise<{ count: number | null; source: Source }> {
  const res = await cg.onchainTokenInfo(PAIRS[company].locked.mint);
  return { count: res.json.data.attributes.holders?.count ?? null, source: res.source };
}

export function fetchIssuer(company: CompanyKey): Promise<IssuerSchedule> {
  return issuerSchedule(company, PAIRS[company].conversion.conversionCostPct ?? 0);
}

export function assembleBaseRow(
  company: CompanyKey,
  mints: { locked: MintTerms; publicShare: MintTerms },
  prices: PerSharePrices,
  totals: CompanyTotals,
  pool: PoolBase,
  holders: { count: number | null; source: Source } | null,
  issuer: IssuerSchedule | null,
): LedgerBaseRow {
  const sources = [...mints.locked.sources, prices.source, totals.source, pool.source];
  if (holders) sources.push(holders.source);
  if (issuer) sources.push(issuer.source);
  return {
    company,
    pair: PAIRS[company],
    locked: mints.locked,
    publicShare: mints.publicShare,
    pool,
    prices,
    holderAccounts: holders?.count ?? null,
    company_totals: totals,
    issuer,
    sources,
  };
}

const ONE_SHARE_RAW = 1_000_000n;

async function ladderFor(company: CompanyKey, locked: MintTerms, pub: MintTerms): Promise<LadderPoint[]> {
  const p = PAIRS[company];
  const pool = p.conversionPool.address;
  const oneSeRaw = rawFromShareEq(1, locked.decimals, locked.multiplierNow);
  const sellQ = (raw: bigint) => jup.quote({ inputMint: p.locked.mint, outputMint: p.publicShare.mint, amountRaw: raw });
  const buyQ = (raw: bigint) => jup.quote({ inputMint: p.publicShare.mint, outputMint: p.locked.mint, amountRaw: raw });

  const [sell1, buy1] = await Promise.all([sellQ(oneSeRaw), buyQ(ONE_SHARE_RAW)]);
  const points: LadderPoint[] = [
    ladderPoint('oneShareEq', 'sell', sell1.json, sell1.source, locked, pub, pool),
    ladderPoint('oneShareEq', 'buy', buy1.json, buy1.source, locked, pub, pool),
  ];
  // Jupiter's own dollar value of each unit quote sizes the dollar rungs, so no outside price is needed
  const usdPerShareEq = Number(sell1.json.swapUsdValue);
  const usdPerShare = Number(buy1.json.swapUsdValue);
  if (!(usdPerShareEq > 0) || !(usdPerShare > 0)) return points;

  const sized = await Promise.all(
    (Object.keys(SIZE_USD) as (keyof typeof SIZE_USD)[]).flatMap((size) => {
      const usd = SIZE_USD[size];
      const sellRaw = rawFromShareEq(usd / usdPerShareEq, locked.decimals, locked.multiplierNow);
      const buyRaw = rawFromShareEq(usd / usdPerShare, pub.decimals, pub.multiplierNow);
      return [
        sellQ(sellRaw).then((r) => ladderPoint(size, 'sell', r.json, r.source, locked, pub, pool)),
        buyQ(buyRaw).then((r) => ladderPoint(size, 'buy', r.json, r.source, locked, pub, pool)),
      ];
    }).map((q) => q.catch(() => null)),
  );
  for (const s of sized) if (s) points.push(s);
  return points;
}

export async function fetchLadders(mints: Record<CompanyKey, { locked: MintTerms; publicShare: MintTerms }>): Promise<Ladders> {
  const poolsP = readClmmPools(COMPANIES.map((c) => PAIRS[c].conversionPool.address)).catch(() => null);
  const rows: LadderRow[] = [];
  for (const c of COMPANIES) {
    const { locked, publicShare } = mints[c];
    const ladder = await ladderFor(c, locked, publicShare);
    const pool = (await poolsP)?.find((x) => x.address === PAIRS[c].conversionPool.address) ?? null;
    rows.push({
      company: c,
      ladder,
      poolFeeBps: pool?.tradeFeeBps ?? null,
      spotRatioOfPar: pool
        ? spotRatioOfPar(
            pool,
            { mint: locked.mint, decimals: locked.decimals, multiplier: locked.multiplierNow },
            { mint: publicShare.mint, decimals: publicShare.decimals, multiplier: publicShare.multiplierNow },
          )
        : null,
      sources: pool ? [pool.source, ...ladder.map((l) => l.source).slice(0, 1)] : ladder.map((l) => l.source).slice(0, 1),
    });
  }
  return { rows };
}

export async function fetchFeeNetting(company: CompanyKey, locked: MintTerms, pub: MintTerms): Promise<FeeNettingCheck> {
  const p = PAIRS[company];
  const oneSeRaw = rawFromShareEq(1, locked.decimals, locked.multiplierNow);
  const [pools, sell, buy] = await Promise.all([
    readClmmPools([p.conversionPool.address]),
    jup.quote({ inputMint: p.locked.mint, outputMint: p.publicShare.mint, amountRaw: oneSeRaw, directOnly: true }),
    jup.quote({ inputMint: p.publicShare.mint, outputMint: p.locked.mint, amountRaw: ONE_SHARE_RAW, directOnly: true }),
  ]);
  const pool = pools[0]!;
  const sides = [
    { decimals: locked.decimals, multiplier: locked.multiplierNow },
    { decimals: pub.decimals, multiplier: pub.multiplierNow },
  ] as const;
  const spot = spotRatioOfPar(pool, { mint: locked.mint, ...sides[0] }, { mint: pub.mint, ...sides[1] });
  const keepPool = 1 - pool.tradeFeeBps / 10_000;
  const keepTransfer = 1 - locked.transferFeeBpsNow / 10_000;
  const sellQuoted = gapFromQuote('sell', sell.json.inAmount, sell.json.outAmount, sides[0], sides[1]).ratioOfPar;
  const buyQuoted = gapFromQuote('buy', buy.json.inAmount, buy.json.outAmount, sides[0], sides[1]).ratioOfPar;
  const sellIfNetted = spot * keepTransfer * keepPool;
  const sellIfNotNetted = spot * keepPool;
  return {
    company,
    spotRatioOfPar: spot,
    poolFeeBps: pool.tradeFeeBps,
    transferFeeBps: locked.transferFeeBpsNow,
    sellQuoted,
    sellIfNetted,
    sellIfNotNetted,
    buyQuoted,
    buyIfNetted: spot / (keepTransfer * keepPool),
    buyIfNotNetted: spot / keepPool,
    nets: Math.abs(sellQuoted - sellIfNetted) < Math.abs(sellQuoted - sellIfNotNetted),
    poolSlot: pool.slot,
    quoteSlot: sell.json.contextSlot ?? null,
    sources: [pool.source, sell.source, buy.source],
  };
}

export async function fetchHedgeTables(withFunding = true): Promise<Record<CompanyKey, HedgeTable>> {
  const { tickers, sources } = await cg.derivativesByRwa(COMPANIES.map((c) => PAIRS[c].rwaId));
  const out = {} as Record<CompanyKey, HedgeTable>;
  for (const c of COMPANIES) {
    const funding: (FundingHistory | null)[] = withFunding
      ? await Promise.all([recentFunding(HL_COIN[c]).catch(() => null), binance.recentFunding(BINANCE_SYMBOL[c]).catch(() => null)])
      : [];
    out[c] = buildHedgeTable(c, tickers, sources, funding.filter((f): f is FundingHistory => f !== null));
  }
  return out;
}

export async function fetchRefusal(company: CompanyKey, locked: MintTerms): Promise<RefusalCheck> {
  const p = PAIRS[company];
  const oneSeRaw = rawFromShareEq(1, locked.decimals, locked.multiplierNow).toString();
  const [res, control] = await Promise.all([
    jup.buildTriggerOrder(p.locked.mint, p.publicShare.mint, oneSeRaw, '970000'),
    jup.buildTriggerOrder(jup.SOL_MINT, jup.USDC_MINT, '100000000', '10000000'),
  ]);
  const refused = Boolean(res.json.error) && !res.json.transaction;
  return {
    mint: p.locked.mint,
    company,
    refused,
    httpStatus: res.status,
    message: res.json.error ?? null,
    code: res.json.code ?? null,
    control: {
      accepted: Boolean(control.json.transaction),
      httpStatus: control.status,
      hasTransaction: Boolean(control.json.transaction),
    },
    makerUsed: jup.THROWAWAY_MAKER,
    source: res.source,
  };
}

/** Dollar price of one public share from a Jupiter quote into USDC. */
export async function fetchPublicUsd(company: CompanyKey): Promise<{ usd: number; source: Source }> {
  const res = await jup.quote({ inputMint: PAIRS[company].publicShare.mint, outputMint: jup.USDC_MINT, amountRaw: ONE_SHARE_RAW });
  return { usd: Number(res.json.outAmount) / 1e6, source: res.source };
}

export async function fetchWallet(
  address: string,
  mints: Record<CompanyKey, { locked: MintTerms; publicShare: MintTerms }>,
): Promise<{ check: WalletCheck; sources: Source[] }> {
  const owner = address.trim();
  if (!sol.looksLikeAddress(owner)) {
    return {
      check: { address: owner, valid: false, holdings: [], totalAtExitUsd: null, totalAtParUsd: null, note: 'That is not a Solana address.' },
      sources: [],
    };
  }
  const { accounts, source } = await sol.tokenAccountsByOwner(owner);
  const sources = [source];
  const holdings: WalletHolding[] = [];
  for (const c of COMPANIES) {
    const { locked, publicShare } = mints[c];
    const mine = accounts.filter((a) => a.mint === locked.mint);
    const raw = mine.reduce((s, a) => s + BigInt(a.amountRaw), 0n);
    if (raw === 0n) continue;
    const shareEq = shareEqFromRaw(raw, locked.decimals, locked.multiplierNow);
    const [sell, usd] = await Promise.all([
      jup.quote({ inputMint: locked.mint, outputMint: publicShare.mint, amountRaw: raw }).catch(() => null),
      fetchPublicUsd(c).catch(() => null),
    ]);
    const exit = sell
      ? gapFromQuote('sell', sell.json.inAmount, sell.json.outAmount, { decimals: locked.decimals, multiplier: locked.multiplierNow }, { decimals: publicShare.decimals, multiplier: publicShare.multiplierNow })
      : null;
    if (sell) sources.push(sell.source);
    if (usd) sources.push(usd.source);
    const atPar = usd ? shareEq * usd.usd : null;
    const atExit = usd && exit ? exit.publicShares * usd.usd : null;
    holdings.push({
      company: c,
      mint: locked.mint,
      tokenAccounts: mine.map((a) => a.pubkey),
      raw: raw.toString(),
      shareEq,
      exitRatioOfPar: exit?.ratioOfPar ?? null,
      valueAtExitUsd: atExit,
      valueAtParUsd: atPar,
      differenceUsd: atPar !== null && atExit !== null ? atPar - atExit : null,
      publicUsdPerShare: usd?.usd ?? null,
      frozen: mine.some((a) => a.frozen),
    });
  }
  const sum = (f: (h: WalletHolding) => number | null) =>
    holdings.length && holdings.every((h) => f(h) !== null) ? holdings.reduce((s, h) => s + f(h)!, 0) : null;
  return {
    check: {
      address: owner,
      valid: true,
      holdings,
      totalAtExitUsd: sum((h) => h.valueAtExitUsd),
      totalAtParUsd: sum((h) => h.valueAtParUsd),
      note: holdings.length ? null : 'This address holds neither locked token.',
    },
    sources,
  };
}
