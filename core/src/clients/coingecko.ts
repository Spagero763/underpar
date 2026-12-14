import { fetchJson, type Fetched } from '../http';

const PUBLIC_HOST = 'https://api.coingecko.com/api/v3';
const PRO_HOST = 'https://pro-api.coingecko.com/api/v3';
const GECKOTERMINAL = 'https://api.geckoterminal.com/api/v2';

export const CG_TTL_MS = 30 * 60 * 1000;
export const SLOW_TTL_MS = 60 * 60 * 1000;

interface Env {
  COINGECKO_API_KEY?: string;
  COINGECKO_API_PLAN?: string;
}

export interface CoinGeckoConfig {
  base: string;
  onchainBase: string;
  headers: Record<string, string>;
  keyed: boolean;
  plan: 'demo' | 'pro' | 'keyless';
}

export function coingeckoConfig(env: Env = process.env as Env): CoinGeckoConfig {
  const key = env.COINGECKO_API_KEY?.trim();
  if (!key) {
    return { base: PUBLIC_HOST, onchainBase: GECKOTERMINAL, headers: {}, keyed: false, plan: 'keyless' };
  }
  const pro = env.COINGECKO_API_PLAN?.trim().toLowerCase() === 'pro';
  const base = pro ? PRO_HOST : PUBLIC_HOST;
  return {
    base,
    onchainBase: `${base}/onchain`,
    headers: { [pro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key']: key },
    keyed: true,
    plan: pro ? 'pro' : 'demo',
  };
}

function get<T>(url: string, label: string, onchain: boolean, ttlMs = CG_TTL_MS): Promise<Fetched<T>> {
  const cfg = coingeckoConfig();
  return fetchJson<T>(url, {
    label,
    attribution: onchain ? 'geckoterminal' : 'coingecko',
    headers: cfg.headers,
    ttlMs,
  });
}

export interface RwaToken {
  id: string;
  symbol: string;
  name: string;
  platforms: Record<string, string>;
  issuer_details: { id: string; name: string } | null;
  perps_market_data?: { volume_24h: number | null; open_interest_24h: number | null };
}

export interface RwaDetail {
  id: string;
  symbol: string;
  name: string;
  asset_type: string;
  tokens?: RwaToken[];
  tokenized_market_data?: {
    current_price: number | null;
    market_cap: number | null;
    total_volume: number | null;
    last_updated: string | null;
  };
  perps_market_data?: { volume_24h: number | null; open_interest_24h: number | null };
  last_updated?: string;
}

export function rwa(id: string) {
  const { base } = coingeckoConfig();
  return get<RwaDetail>(
    `${base}/rwas/${id}?tokens=true&tokenized_market_data=true&perps_market_data=true`,
    `CoinGecko /rwas/${id}`,
    false,
    SLOW_TTL_MS,
  );
}

export function rwasList() {
  const { base } = coingeckoConfig();
  return get<{ id: string; symbol: string; name: string; asset_type: string }[]>(
    `${base}/rwas/list`,
    'CoinGecko /rwas/list',
    false,
    24 * 60 * 60 * 1000,
  );
}

export interface MarketRow {
  id: string;
  symbol: string;
  name: string;
  current_price: number | null;
  market_cap: number | null;
  total_volume: number | null;
  last_updated: string | null;
}

export function marketsByCategory(category: string) {
  const { base } = coingeckoConfig();
  return get<MarketRow[]>(
    `${base}/coins/markets?vs_currency=usd&category=${category}&per_page=250&page=1`,
    `CoinGecko /coins/markets, category ${category}`,
    false,
  );
}

export function marketsByIds(ids: string[]) {
  const { base } = coingeckoConfig();
  return get<MarketRow[]>(
    `${base}/coins/markets?vs_currency=usd&ids=${ids.join(',')}&per_page=250&page=1`,
    `CoinGecko /coins/markets, ${ids.length} ids`,
    false,
  );
}

export interface MarketChart {
  prices: [number, number][];
  market_caps: [number, number][];
  total_volumes: [number, number][];
}

export function marketChartDaily(id: string, days = 365) {
  const { base } = coingeckoConfig();
  return get<MarketChart>(
    `${base}/coins/${id}/market_chart?vs_currency=usd&days=${days}&interval=daily`,
    `CoinGecko market_chart, ${id}`,
    false,
    6 * 60 * 60 * 1000,
  );
}

export interface DerivativeTicker {
  market: string;
  symbol: string;
  index_id: string;
  coin_id: string | null;
  rwa_id: string | null;
  exchange_id: string;
  price: string | null;
  contract_type: string;
  index: number | null;
  basis: number | null;
  spread: number | null;
  funding_rate: number | null;
  open_interest: number | null;
  volume_24h: number | null;
  last_traded_at: number | null;
  expired_at: number | null;
}

const DERIV_PAGE = 100;

/** Pages until a short page comes back; the documented page size cap is 100. */
export async function derivativesByRwa(rwaIds: string[], maxPages = 4) {
  const { base } = coingeckoConfig();
  const out: DerivativeTicker[] = [];
  const sources = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await get<DerivativeTicker[]>(
      `${base}/derivatives?rwa_ids=${rwaIds.join(',')}&per_page=${DERIV_PAGE}&page=${page}`,
      `CoinGecko /derivatives, ${rwaIds.join(' and ')}, page ${page}`,
      false,
      SLOW_TTL_MS,
    );
    out.push(...res.json);
    sources.push(res.source);
    if (res.json.length < DERIV_PAGE) break;
  }
  return { tickers: out, sources };
}

export interface CoinTicker {
  base: string;
  target: string;
  market: { name: string; identifier: string };
  last: number;
  volume: number;
  converted_last: { usd: number };
  converted_volume: { usd: number };
  cost_to_move_up_usd?: number;
  cost_to_move_down_usd?: number;
  bid_ask_spread_percentage: number | null;
  is_stale: boolean;
  trade_url: string | null;
}

export function tickersWithDepth(id: string) {
  const { base } = coingeckoConfig();
  return get<{ name: string; tickers: CoinTicker[] }>(
    `${base}/coins/${id}/tickers?depth=true&order=volume_desc`,
    `CoinGecko tickers with depth, ${id}`,
    false,
  );
}

export interface OnchainTokenInfo {
  data: {
    attributes: {
      address: string;
      name: string;
      symbol: string;
      decimals: number;
      coingecko_coin_id: string | null;
      holders?: {
        count: number | null;
        distribution_percentage?: Record<string, number | string | null>;
        last_updated?: string;
      } | null;
      gt_score?: number | null;
      mint_authority?: string | null;
      freeze_authority?: string | null;
    };
  };
}

export function onchainTokenInfo(mint: string) {
  const { onchainBase } = coingeckoConfig();
  return get<OnchainTokenInfo>(
    `${onchainBase}/networks/solana/tokens/${mint}/info`,
    `GeckoTerminal token info, ${mint.slice(0, 4)}...${mint.slice(-4)}`,
    true,
    6 * SLOW_TTL_MS,
  );
}

export interface OnchainPool {
  id: string;
  attributes: {
    address: string;
    name: string;
    pool_created_at: string | null;
    base_token_price_usd: string | null;
    quote_token_price_usd: string | null;
    reserve_in_usd: string | null;
    pool_fee_percentage?: string | null;
    volume_usd: { h24: string | null };
    transactions: { h24: { buys: number; sells: number; buyers: number | null; sellers: number | null; unique_traders?: number | null } };
  };
  relationships: {
    base_token: { data: { id: string } };
    quote_token: { data: { id: string } };
    dex: { data: { id: string } };
  };
}

export function onchainTokenPools(mint: string) {
  const { onchainBase } = coingeckoConfig();
  return get<{ data: OnchainPool[] }>(
    `${onchainBase}/networks/solana/tokens/${mint}/pools?page=1`,
    `GeckoTerminal pools, ${mint.slice(0, 4)}...${mint.slice(-4)}`,
    true,
    5 * 60 * 1000,
  );
}

export function onchainPool(address: string) {
  const { onchainBase } = coingeckoConfig();
  return get<{ data: OnchainPool }>(
    `${onchainBase}/networks/solana/pools/${address}`,
    `GeckoTerminal pool, ${address.slice(0, 4)}...${address.slice(-4)}`,
    true,
    5 * 60 * 1000,
  );
}

export function onchainPoolsMulti(addresses: string[]) {
  const { onchainBase } = coingeckoConfig();
  return get<{ data: OnchainPool[] }>(
    `${onchainBase}/networks/solana/pools/multi/${addresses.join(',')}`,
    `GeckoTerminal pools, ${addresses.length} addresses`,
    true,
  );
}

export interface OhlcvQuery {
  timeframe: 'day' | 'hour' | 'minute';
  aggregate?: number;
  /** unix seconds; candles strictly before this time */
  before?: number;
  limit?: number;
  currency?: 'usd' | 'token';
  token?: 'base' | 'quote';
}

export interface OhlcvResponse {
  data: { attributes: { ohlcv_list: [number, number, number, number, number, number][] } };
  meta: {
    base: { address: string; name: string; symbol: string; coingecko_coin_id: string | null };
    quote: { address: string; name: string; symbol: string; coingecko_coin_id: string | null };
  };
}

export function poolOhlcv(pool: string, q: OhlcvQuery) {
  const { onchainBase } = coingeckoConfig();
  const p = new URLSearchParams();
  p.set('aggregate', String(q.aggregate ?? 1));
  if (q.before) p.set('before_timestamp', String(q.before));
  p.set('limit', String(q.limit ?? 1000));
  p.set('currency', q.currency ?? 'usd');
  if (q.token) p.set('token', q.token);
  return get<OhlcvResponse>(
    `${onchainBase}/networks/solana/pools/${pool}/ohlcv/${q.timeframe}?${p.toString()}`,
    `GeckoTerminal OHLCV, pool ${pool.slice(0, 4)}...${pool.slice(-4)}`,
    true,
    6 * 60 * 60 * 1000,
  );
}

export interface PoolTrade {
  attributes: {
    block_timestamp: string;
    tx_hash: string;
    tx_from_address: string;
    kind: 'buy' | 'sell';
    volume_in_usd: string;
    from_token_address: string;
    to_token_address: string;
    from_token_amount: string;
    to_token_amount: string;
  };
}

export function poolTrades(pool: string) {
  const { onchainBase } = coingeckoConfig();
  return get<{ data: PoolTrade[] }>(
    `${onchainBase}/networks/solana/pools/${pool}/trades`,
    `GeckoTerminal trades, pool ${pool.slice(0, 4)}...${pool.slice(-4)}`,
    true,
    5 * 60 * 1000,
  );
}
