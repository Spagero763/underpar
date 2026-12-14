import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTRADAY_INTERVAL_MIN, replayFromFiles } from '../src/build';
import * as cg from '../src/clients/coingecko';
import { base58 } from '../src/clients/raydium';
import * as sol from '../src/clients/solana';
import { diskCache } from '../src/dev/diskCache';
import { prettyJson } from '../src/dev/format';
import { pageReader, verifyIssuerQuotes } from '../src/dev/issuerPage';
import {
  assembleBaseRow,
  fetchCompanyTotals,
  fetchFeeNetting,
  fetchHedgeTables,
  fetchHolderCount,
  fetchIssuer,
  fetchLadders,
  fetchMarketRows,
  fetchMints,
  fetchPoolStats,
  fetchRefusal,
  fetchWallet,
  marketPrices,
  pricesFromRows,
} from '../src/fetchers';
import type { CandleFile, ChecksFile, HedgeFile, HoldersFile, IssuerPlanFile, LedgerFile, SeriesFile } from '../src/files';
import { headlines } from '../src/headlines';
import { configureHttp } from '../src/http';
import { composeLedger } from '../src/ledger';
import { midnightPoints, isoDay, round } from '../src/math';
import { buildIssuerPlan } from '../src/plan';
import { COMPANIES, OPENAI_WRAPPER_IDS, PAIRS } from '../src/registry';
import { buildOpenAiWrappers } from '../src/wrappers';
import type { CompanyKey, HolderStats, SnapshotMeta, Source } from '../src/types';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = join(here, '..', '..', 'data');
const cacheDir = join(here, '..', '.cache');
const fresh = process.argv.includes('--fresh');
const keyed = cg.coingeckoConfig().keyed;

mkdirSync(dataDir, { recursive: true });
mkdirSync(cacheDir, { recursive: true });
configureHttp({
  backend: diskCache(join(cacheDir, 'http')),
  backendFirst: !fresh,
  tries: 6,
  timeoutMs: 240_000,
  // keyless hosts allow about 5 calls a minute and the address is shared
  gaps: {
    'api.coingecko.com': keyed ? 2_500 : 16_000,
    'pro-api.coingecko.com': 500,
    'api.geckoterminal.com': 14_000,
    'lite-api.jup.ag': 1_500,
    'api.mainnet-beta.solana.com': 2_500,
    'api.hyperliquid.xyz': 1_500,
    'fapi.binance.com': 1_500,
    'prestocks.com': 3_000,
  },
  log: (line) => {
    appendFileSync(join(cacheDir, 'fetch.log'), line + '\n');
    console.error(line.slice(0, 200));
  },
});

const write = (name: string, value: unknown) => {
  writeFileSync(join(dataDir, name), prettyJson(value));
  console.log(`wrote data/${name}`);
};

const sec = (iso: string) => Date.parse(iso) / 1000;
const builtAt = new Date().toISOString();

async function seriesFile(): Promise<SeriesFile> {
  const ids = [
    ...COMPANIES.flatMap((c) => [PAIRS[c].locked.coingeckoId, PAIRS[c].xstock.coingeckoId, PAIRS[c].publicShare.coingeckoId]),
    ...OPENAI_WRAPPER_IDS,
  ].filter((id): id is string => id !== null);
  const series: SeriesFile['series'] = {};
  for (const id of ids) {
    const res = await cg.marketChartDaily(id);
    const prices = res.json.prices;
    const last = prices.at(-1);
    series[id] = {
      source: res.source,
      points: midnightPoints(prices).map(([t, v]) => [isoDay(t), v]),
      latest: last && last[0] % 86_400_000 !== 0 ? [new Date(last[0]).toISOString(), last[1]] : null,
    };
  }
  return {
    builtAt,
    note: 'CoinGecko /coins/{id}/market_chart?days=365&interval=daily, prices only, untouched. Data by CoinGecko API.',
    series,
  };
}

const CANDLE_PLAN: { key: string; pool: string; name: string; dex: string; unit: string; q: cg.OhlcvQuery }[] = [
  {
    key: 'anthropicLockedIntraday',
    pool: '9thgWVMJUKiiotrVmzhEy1MWPyvkNsUSwKbp8ZFsuhA2',
    name: 'ANTHRP / USDC',
    dex: 'Meteora',
    unit: 'USD per raw Anthropic PreStocks token (10 share-equivalents)',
    q: { timeframe: 'minute', aggregate: INTRADAY_INTERVAL_MIN, before: sec('2026-11-21T12:00:00Z'), limit: 300 },
  },
  {
    key: 'anthropicPublicIntraday',
    pool: '4v6geaGFiFfQP9HbrxSLdwFKsda8V7jr99ADYq9NtJV1',
    name: 'ANT / USDC',
    dex: 'Raydium CLMM',
    unit: 'USD per ANT share token',
    q: { timeframe: 'minute', aggregate: INTRADAY_INTERVAL_MIN, before: sec('2026-11-21T12:00:00Z'), limit: 300 },
  },
  {
    key: 'spacexLockedIntraday',
    pool: 'v4D5b4knJ83WzErtDiugxChUZUfWxe2FtDLguarvgFc',
    name: 'SPACEX / USDC',
    dex: 'Meteora',
    unit: 'USD per raw SpaceX PreStocks token (5 share-equivalents)',
    q: { timeframe: 'minute', aggregate: INTRADAY_INTERVAL_MIN, before: sec('2026-06-14T12:00:00Z'), limit: 300 },
  },
  {
    key: 'spacexPublicIntraday',
    pool: 'CsioJDbZethDNdy6M6HV5ECeowF8zm7BFvTBcb7FZeCt',
    name: 'SPCX / USDC',
    dex: 'ZeroFi',
    unit: 'USD per SPCX share token',
    q: { timeframe: 'minute', aggregate: INTRADAY_INTERVAL_MIN, before: sec('2026-06-14T12:00:00Z'), limit: 300 },
  },
  {
    key: 'anthropicPoolDaily',
    pool: PAIRS.anthropic.conversionPool.address,
    name: 'ANT / ANTHRP',
    dex: 'Raydium CLMM',
    unit: 'raw Anthropic PreStocks tokens per ANT, as traded',
    q: { timeframe: 'day', limit: 1000, currency: 'token' },
  },
  {
    key: 'spacexPoolDaily',
    pool: PAIRS.spacex.conversionPool.address,
    name: 'SPACEX / SPCX',
    dex: 'Raydium CLMM',
    unit: 'SPCX per raw SpaceX PreStocks token, as traded',
    q: { timeframe: 'day', limit: 1000, currency: 'token' },
  },
];

async function candleFile(): Promise<CandleFile> {
  const sets: CandleFile['sets'] = {};
  for (const p of CANDLE_PLAN) {
    const res = await cg.poolOhlcv(p.pool, p.q);
    sets[p.key] = { pool: p.pool, name: p.name, dex: p.dex, unit: p.unit, source: res.source, candles: res.json.data.attributes.ohlcv_list };
  }
  return { builtAt, note: 'GeckoTerminal pool OHLCV, untouched. On-chain data by GeckoTerminal.', sets };
}

interface ProgramAccount {
  pubkey: string;
  account: { data: [string, string] };
}

/** Every token account of a mint: owner and amount only. One heavy call per mint, so it runs in the snapshot, never live. */
async function holderStats(company: CompanyKey, multiplier: number, perShareUsd: number): Promise<HolderStats> {
  const mint = PAIRS[company].locked.mint;
  const { result, source } = await sol.rpc<ProgramAccount[]>(
    'getProgramAccounts',
    [sol.TOKEN_2022, { encoding: 'base64', dataSlice: { offset: 32, length: 40 }, filters: [{ memcmp: { offset: 0, bytes: mint } }] }],
    0,
  );
  const byOwner = new Map<string, bigint>();
  let withBalance = 0;
  for (const r of result) {
    const b = Buffer.from(r.account.data[0], 'base64');
    if (b.length < 40) continue;
    const raw = b.readBigUInt64LE(32);
    if (raw > 0n) withBalance++;
    const owner = base58(new Uint8Array(b.subarray(0, 32)));
    byOwner.set(owner, (byOwner.get(owner) ?? 0n) + raw);
  }
  const shareEq = [...byOwner.values()].map((raw) => (Number(raw) / 10 ** PAIRS[company].locked.decimals) * multiplier).sort((a, b) => b - a);
  const total = shareEq.reduce((s, v) => s + v, 0);
  const atLeast = (min: number) => shareEq.filter((v) => v >= min).length;
  return {
    company,
    mint,
    tokenAccounts: result.length,
    accountsWithBalance: withBalance,
    owners: byOwner.size,
    ownersWithBalance: [...byOwner.values()].filter((raw) => raw > 0n).length,
    ownersByUsd: [1, 10, 100, 1000, 10000].map((minUsd) => ({ minUsd, owners: atLeast(minUsd / perShareUsd) })),
    ownersByShareEq: [0.1, 1, 10, 100, 1000].map((minShareEq) => ({ minShareEq, owners: atLeast(minShareEq) })),
    top10Pct: round((shareEq.slice(0, 10).reduce((s, v) => s + v, 0) / total) * 100, 2),
    perShareUsd,
    source: { ...source, label: 'Solana RPC getProgramAccounts, every token account of the mint' },
  };
}

const DEFAULT_WALLET = '2Vjndc9gXQsFJCxnroUVRMErqK8a1v8Azs1Qz6ftCitW';

async function main() {
  const series = await seriesFile();
  write('coingecko-series.json', series);
  const candles = await candleFile();
  write('pool-candles.json', candles);

  const replays = { anthropic: replayFromFiles('anthropic', series, candles), spacex: replayFromFiles('spacex', series, candles) };
  write('replay-anthropic.json', replays.anthropic);
  write('replay-spacex.json', replays.spacex);

  const mints = await fetchMints();
  const market = await fetchMarketRows();
  const pools = await fetchPoolStats();
  const baseRows = [];
  for (const c of COMPANIES) {
    const totals = await fetchCompanyTotals(c);
    const holders = await fetchHolderCount(c);
    const issuer = await fetchIssuer(c);
    baseRows.push(assembleBaseRow(c, mints[c], pricesFromRows(c, market.rows, market.source), totals, pools[c], holders, issuer));
  }
  const ladders = await fetchLadders(mints);

  const reader = pageReader(join(cacheDir, 'pages-text'));
  const planPath = join(dataDir, 'issuer-plan.json');
  const readings: IssuerPlanFile['readings'] = existsSync(planPath) ? (JSON.parse(readFileSync(planPath, 'utf8')) as IssuerPlanFile).readings : [];
  const plans = {} as IssuerPlanFile['plans'];
  for (const c of COMPANIES) {
    const schedule = baseRows.find((r) => r.company === c)!.issuer;
    if (!schedule) throw new Error(`no issuer plan for ${c}`);
    // the first step is stamped with the read date, so only its level is compared
    const shape = (steps: { date: string; markDiscountPct: number }[]) => JSON.stringify([steps[0]?.markDiscountPct, steps.slice(1)]);
    const readAt = schedule.source.fetchedAt;
    const last = readings.filter((r) => r.company === c).at(-1);
    if (last && shape(last.steps) === shape(schedule.steps)) last.lastSeenAt = readAt;
    else readings.push({ company: c, readAt, lastSeenAt: readAt, steps: schedule.steps });
    plans[c] = buildIssuerPlan(PAIRS[c], schedule, replays[c].poolDaily, await verifyIssuerQuotes(c, reader, !fresh), readings);
  }
  const planFile: IssuerPlanFile = {
    builtAt,
    note: 'The issuer publishes the step in force and the steps ahead, never the steps behind. readings keeps each version this build has seen, so a history accrues from the first build on.',
    plans,
    readings,
  };
  write('issuer-plan.json', planFile);
  const base = { epoch: mints.anthropic.locked.epoch, rows: baseRows, market: { prices: marketPrices(market.rows), source: market.source } };
  const ledgerFile: LedgerFile = { builtAt, base, ladders };
  write('ledger.json', ledgerFile);
  const ledger = composeLedger(ledgerFile.base, ladders, Date.parse(builtAt));

  const hedge: HedgeFile = { builtAt, tables: await fetchHedgeTables(true) };
  write('hedge.json', hedge);

  const charts = Object.fromEntries(OPENAI_WRAPPER_IDS.map((id) => [id, series.series[id]!.points.map(([d, v]) => [Date.parse(`${d}T00:00:00Z`), v] as [number, number])]));
  const wrapperSources: Source[] = [market.source, ...OPENAI_WRAPPER_IDS.map((id) => series.series[id]!.source)];
  const wrappers = buildOpenAiWrappers(charts, base.market.prices, wrapperSources);
  write('openai-wrappers.json', { builtAt, ...wrappers });

  const stats = {} as HoldersFile['stats'];
  for (const c of COMPANIES) {
    const perShare = baseRows.find((r) => r.company === c)!.prices.lockedUsdPerShare;
    if (perShare === null) throw new Error(`no per-share price for ${c}`);
    stats[c] = await holderStats(c, mints[c].locked.multiplierNow, perShare);
  }
  const holders: HoldersFile = {
    builtAt,
    note: 'Counted from every Token-2022 account of each mint. Most accounts hold dust: compare accountsWithBalance with ownersByUsd.',
    stats,
  };
  write('holders.json', holders);

  const refusal = {} as ChecksFile['refusal'];
  const feeNetting = {} as ChecksFile['feeNetting'];
  for (const c of COMPANIES) {
    refusal[c] = await fetchRefusal(c, mints[c].locked);
    feeNetting[c] = await fetchFeeNetting(c, mints[c].locked, mints[c].publicShare);
  }
  const wallet = await fetchWallet(DEFAULT_WALLET, mints);
  const checks: ChecksFile = {
    builtAt,
    refusal,
    feeNetting,
    defaultWallet: {
      address: DEFAULT_WALLET,
      why: 'An ordinary wallet whose only Token-2022 accounts are the two locked tokens. Not an exchange, a pool or the issuer.',
      check: wallet.check,
      sources: wallet.sources,
    },
  };
  write('checks.json', checks);

  const meta: SnapshotMeta = {
    builtAt,
    epoch: ledger.epoch,
    files: ['coingecko-series.json', 'pool-candles.json', 'replay-anthropic.json', 'replay-spacex.json', 'ledger.json', 'issuer-plan.json', 'hedge.json', 'openai-wrappers.json', 'holders.json', 'checks.json'],
    headlines: headlines({ replays, ledger, hedge, wrappers, holders, checks, plans: planFile }),
  };
  write('meta.json', meta);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
