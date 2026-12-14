import {
  assembleBaseRow,
  fetchCompanyTotals,
  fetchHedgeTables,
  fetchIssuer,
  fetchLadders,
  fetchMarketRows,
  fetchMints,
  fetchPoolStats,
  fetchRefusal,
  fetchWallet,
  marketPrices,
  pricesFromRows,
} from './fetchers';
import { looksLikeAddress } from './clients/solana';
import { seriesToPrices } from './files';
import { composeLedger, type Ladders, type LedgerBase, type LedgerBaseRow } from './ledger';
import { holderChoices, outcomes } from './math';
import { COMPANIES, OPENAI_WRAPPER_IDS } from './registry';
import {
  DEFAULT_WALLET,
  SNAPSHOT_BUILT_AT,
  snapshotChecks,
  snapshotHedge,
  snapshotLedgerFile,
  snapshotPlans,
  snapshotReplay,
  snapshotSeries,
  snapshotWrappers,
} from './snapshot';
import type {
  CompanyKey,
  HedgeTable,
  HolderChoices,
  IssuerPlan,
  Ledger,
  ListingReplay,
  Live,
  MintTerms,
  OpenAiWrappers,
  OutcomeSet,
  RefusalCheck,
  Source,
  WalletCheck,
} from './types';
import { buildOpenAiWrappers } from './wrappers';

/**
 * Cache windows the site should give each function, in seconds.
 * With these, a server that is never idle makes about 7,200 CoinGecko calls in a 30-day month.
 */
export const REVALIDATE_SECONDS = {
  ledgerBase: 1800,
  ladders: 45,
  hedge: 3600,
  refusal: 600,
  wallet: 60,
} as const;

const offline = () => process.env.UNDERPAR_OFFLINE === '1';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const stamp = `the snapshot of ${SNAPSHOT_BUILT_AT.slice(0, 16).replace('T', ' ')} UTC`;

function fromSnapshot<T>(data: T, sources: Source[], reason: string): Live<T> {
  return { data, origin: 'snapshot', asOf: SNAPSHOT_BUILT_AT, sources, warnings: [`Showing ${stamp}: ${reason}.`] };
}

const snapBase = (): LedgerBase => snapshotLedgerFile.base;
const snapRow = (c: CompanyKey): LedgerBaseRow => snapBase().rows.find((r) => r.company === c)!;

async function liveMints(warnings: string[]): Promise<Record<CompanyKey, { locked: MintTerms; publicShare: MintTerms }>> {
  if (!offline()) {
    try {
      return await fetchMints();
    } catch (e) {
      warnings.push(`Mint terms are from ${stamp} (${why(e)}).`);
    }
  }
  const out = {} as Record<CompanyKey, { locked: MintTerms; publicShare: MintTerms }>;
  for (const c of COMPANIES) out[c] = { locked: snapRow(c).locked, publicShare: snapRow(c).publicShare };
  return out;
}

/** Mint terms, CoinGecko figures, pool statistics and the issuer's plan. Each part falls back on its own. */
export async function getLedgerBase(): Promise<Live<LedgerBase>> {
  const snap = snapBase();
  if (offline()) return fromSnapshot(snap, snap.rows.flatMap((r) => r.sources), 'live calls are switched off');
  const warnings: string[] = [];
  let liveParts = 0;
  const part = async <T>(name: string, run: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      const v = await run();
      liveParts++;
      return v;
    } catch (e) {
      warnings.push(`${name} are from ${stamp} (${why(e)}).`);
      return fallback;
    }
  };

  const [mints, market, pools] = await Promise.all([
    part('Mint terms', fetchMints, null),
    part('CoinGecko prices', fetchMarketRows, null),
    part('Pool figures', fetchPoolStats, null),
  ]);
  const rows: LedgerBaseRow[] = [];
  for (const c of COMPANIES) {
    const s = snapRow(c);
    const [totals, issuer] = await Promise.all([
      part(`${s.pair.companyName} company totals`, () => fetchCompanyTotals(c), s.company_totals),
      part(`${s.pair.companyName} issuer plan figures`, () => fetchIssuer(c), s.issuer),
    ]);
    rows.push({
      ...assembleBaseRow(
        c,
        mints ? mints[c] : { locked: s.locked, publicShare: s.publicShare },
        market ? pricesFromRows(c, market.rows, market.source) : s.prices,
        totals,
        pools ? pools[c] : s.pool,
        null,
        issuer,
      ),
      // counting holders needs a paid endpoint or a very large RPC call, so the snapshot count stands
      holderAccounts: s.holderAccounts,
    });
  }
  const base: LedgerBase = {
    epoch: mints ? mints.anthropic.locked.epoch : snap.epoch,
    rows,
    market: market ? { prices: marketPrices(market.rows), source: market.source } : snap.market,
  };
  return {
    data: base,
    origin: liveParts > 0 ? 'live' : 'snapshot',
    asOf: liveParts > 0 ? new Date().toISOString() : SNAPSHOT_BUILT_AT,
    sources: rows.flatMap((r) => r.sources),
    warnings,
  };
}

/** Jupiter quotes at four sizes in both directions, and the pool's own price and fee. */
export async function getLadders(): Promise<Live<Ladders>> {
  const snap = snapshotLedgerFile.ladders;
  const snapSources = snap.rows.flatMap((r) => r.sources);
  if (offline()) return fromSnapshot(snap, snapSources, 'live calls are switched off');
  const warnings: string[] = [];
  try {
    const mints = await liveMints(warnings);
    const ladders = await fetchLadders(mints);
    if (ladders.rows.some((r) => !r.ladder.some((p) => p.size === 'oneShareEq' && p.direction === 'sell'))) {
      throw new Error('a quote is missing');
    }
    return { data: ladders, origin: 'live', asOf: new Date().toISOString(), sources: ladders.rows.flatMap((r) => r.sources), warnings };
  } catch (e) {
    return fromSnapshot(snap, snapSources, `Jupiter quotes could not be read (${why(e)})`);
  }
}

export function composeLive(base: Live<LedgerBase>, ladders: Live<Ladders>, nowMs = Date.now()): Live<Ledger> {
  return {
    data: composeLedger(base.data, ladders.data, nowMs),
    origin: base.origin === 'live' || ladders.origin === 'live' ? 'live' : 'snapshot',
    asOf: ladders.asOf,
    sources: [...base.sources, ...ladders.sources],
    warnings: [...base.warnings, ...ladders.warnings],
  };
}

export async function getLedger(): Promise<Live<Ledger>> {
  const [base, ladders] = await Promise.all([getLedgerBase(), getLadders()]);
  return composeLive(base, ladders);
}

export async function getHedgeTables(): Promise<Live<Record<CompanyKey, HedgeTable>>> {
  const snap = snapshotHedge.tables;
  const snapSources = COMPANIES.flatMap((c) => snap[c].sources);
  if (offline()) return fromSnapshot(snap, snapSources, 'live calls are switched off');
  try {
    const tables = await fetchHedgeTables(true);
    const warnings: string[] = [];
    for (const c of COMPANIES) {
      if (tables[c].venueCount === 0) throw new Error('no perpetual markets returned');
      const missing = snap[c].fundingByVenue.filter((f) => !tables[c].fundingByVenue.some((g) => g.venue === f.venue));
      if (missing.length) {
        const fundingByVenue = [...tables[c].fundingByVenue, ...missing];
        tables[c] = {
          ...tables[c],
          fundingByVenue,
          fundingHistory: fundingByVenue.find((f) => f.venue === 'Hyperliquid') ?? null,
          sources: [...tables[c].sources, ...missing.map((f) => f.source)],
        };
        warnings.push(`Funding on ${missing.map((f) => f.venue).join(' and ')} for ${c} is from ${stamp}.`);
      }
    }
    return { data: tables, origin: 'live', asOf: new Date().toISOString(), sources: COMPANIES.flatMap((c) => tables[c].sources), warnings };
  } catch (e) {
    return fromSnapshot(snap, snapSources, `the derivatives list could not be read (${why(e)})`);
  }
}

export async function getHedgeTable(company: CompanyKey): Promise<Live<HedgeTable>> {
  const all = await getHedgeTables();
  return { ...all, data: all.data[company], sources: all.data[company].sources };
}

export async function checkRefusal(company: CompanyKey): Promise<Live<RefusalCheck>> {
  const snap = snapshotChecks.refusal[company];
  if (offline()) return fromSnapshot(snap, [snap.source], 'live calls are switched off');
  const warnings: string[] = [];
  try {
    const mints = await liveMints(warnings);
    const check = await fetchRefusal(company, mints[company].locked);
    return { data: check, origin: 'live', asOf: check.source.fetchedAt, sources: [check.source], warnings };
  } catch (e) {
    return fromSnapshot(snap, [snap.source], `Jupiter could not be reached (${why(e)})`);
  }
}

export async function checkWallet(address: string = DEFAULT_WALLET): Promise<Live<WalletCheck>> {
  const snap = snapshotChecks.defaultWallet;
  const isDefault = address.trim() === snap.address;
  if (!looksLikeAddress(address.trim())) {
    return {
      data: { address: address.trim(), valid: false, holdings: [], totalAtExitUsd: null, totalAtParUsd: null, note: 'That is not a Solana address.' },
      origin: 'live',
      asOf: new Date().toISOString(),
      sources: [],
      warnings: [],
    };
  }
  const unavailable = (reason: string): Live<WalletCheck> =>
    isDefault
      ? fromSnapshot(snap.check, snap.sources, reason)
      : fromSnapshot(
          { address: address.trim(), valid: true, holdings: [], totalAtExitUsd: null, totalAtParUsd: null, note: 'This address could not be read just now. Try again in a minute.' },
          [],
          reason,
        );
  if (offline()) return unavailable('live calls are switched off');
  const warnings: string[] = [];
  try {
    const mints = await liveMints(warnings);
    const { check, sources } = await fetchWallet(address, mints);
    return { data: check, origin: 'live', asOf: new Date().toISOString(), sources, warnings };
  } catch (e) {
    return unavailable(`the Solana RPC could not be read (${why(e)})`);
  }
}

/** Spread history comes from the snapshot; current prices come from the ledger's one markets call when given. */
export function getOpenAiWrappers(base?: Live<LedgerBase>): Live<OpenAiWrappers> {
  const { builtAt: _builtAt, ...snap } = snapshotWrappers;
  if (!base || base.origin === 'snapshot' || !base.data.market) {
    return { data: snap, origin: 'snapshot', asOf: SNAPSHOT_BUILT_AT, sources: snap.sources, warnings: [] };
  }
  const charts = Object.fromEntries(OPENAI_WRAPPER_IDS.map((id) => [id, seriesToPrices(snapshotSeries.series[id]?.points ?? [])]));
  const sources = [base.data.market.source, ...snap.sources.slice(1)];
  return {
    data: buildOpenAiWrappers(charts, base.data.market.prices, sources, snap.series),
    origin: 'live',
    asOf: base.asOf,
    sources,
    warnings: [`The spread history runs to ${snap.series.at(-1)?.date}; prices are current.`],
  };
}

export function getReplay(company: CompanyKey): Live<ListingReplay> {
  const replay = snapshotReplay(company);
  return { data: replay, origin: 'snapshot', asOf: replay.fetchedAt, sources: replay.sources, warnings: [] };
}

/**
 * The issuer's plan with its quotes and unlock groups from the snapshot, and the steps from the live ledger when given.
 * The quotes are re-checked against the issuer's page only when the snapshot is rebuilt.
 */
export function getIssuerPlan(company: CompanyKey, base?: Live<LedgerBase>): Live<IssuerPlan> {
  const snap = snapshotPlans.plans[company];
  const live = base?.origin === 'live' ? base.data.rows.find((r) => r.company === company)?.issuer : null;
  if (!live || live.source.fetchedAt === snap.sources[0]?.fetchedAt) {
    return { data: snap, origin: 'snapshot', asOf: snapshotPlans.builtAt, sources: snap.sources, warnings: [] };
  }
  const sources = [live.source, ...snap.sources.slice(1)];
  return {
    data: { ...snap, steps: live.steps, zeroDate: live.zeroDate, sources },
    origin: 'live',
    asOf: live.source.fetchedAt,
    sources,
    warnings: [],
  };
}

const nearest = (row: Ledger['rows'][number], direction: 'buy' | 'sell', sizeUsd: number) => {
  const points = row.ladder.filter((p) => p.direction === direction);
  const sized = points.filter((p) => p.usdValue !== null);
  return sized.length ? sized.reduce((a, b) => (Math.abs(b.usdValue! - sizeUsd) < Math.abs(a.usdValue! - sizeUsd) ? b : a)) : points[0]!;
};

/**
 * A buyer today: the plan holds, the gap ends where SpaceX stands, or it does not close.
 * hedgeCosts prices the plan outcome on every venue with a measured funding record.
 */
export function buyerOutcomes(
  ledger: Ledger,
  hedge: Record<CompanyKey, HedgeTable>,
  company: CompanyKey,
  sizeUsd: number,
  hedged: boolean,
  shortFundingAnnualPct?: number,
): OutcomeSet {
  const row = ledger.rows.find((r) => r.company === company)!;
  const spacex = ledger.rows.find((r) => r.company === 'spacex')!;
  return outcomes(
    {
      sizeUsd,
      entryRatioOfPar: nearest(row, 'buy', sizeUsd).ratioOfPar,
      days: row.daysToFinalUnlock,
      hedged,
      shortFundingAnnualPct: shortFundingAnnualPct ?? hedge[company].fundingHistory?.annualisedPct ?? 0,
      conversionCostPct: row.pair.conversion.conversionCostPct ?? 0,
      exitTransferFeeBps: row.locked.transferFeeBpsNow,
      poolFeeBps: row.pool.feeBps ?? 0,
      spacexPathExitRatio: nearest(spacex, 'sell', sizeUsd).ratioOfPar,
      noConvergenceExitRatio: nearest(row, 'sell', sizeUsd).ratioOfPar,
    },
    hedge[company].fundingByVenue,
  );
}

/** A holder today: sell now, rest an order at a chosen fraction of par, or wait for the plan and convert. */
export function holderOptions(
  ledger: Ledger,
  company: CompanyKey,
  shareEq: number,
  restAtFractionOfPar: number,
  publicUsdPerShare?: number,
): HolderChoices | null {
  const row = ledger.rows.find((r) => r.company === company)!;
  const usd = publicUsdPerShare ?? row.prices.backpackUsdPerShare ?? row.prices.xstockUsdPerShare;
  if (usd === null) return null;
  const sizeUsd = shareEq * usd;
  return holderChoices({
    shareEq,
    publicUsdPerShare: usd,
    sellNowRatioOfPar: nearest(row, 'sell', sizeUsd).ratioOfPar,
    conversionCostPct: row.pair.conversion.conversionCostPct ?? 0,
    transferFeeBps: row.locked.transferFeeBpsNow,
    restAtFractionOfPar,
    poolBuyRatioOfPar: nearest(row, 'buy', sizeUsd).ratioOfPar,
    daysToPlanEnd: row.daysToFinalUnlock,
    planEndDate: row.issuer?.zeroDate ?? row.pair.finalUnlockDate,
  });
}
