import type { LedgerBase, Ladders } from './ledger';
import type { PlanReading } from './plan';
import type { RawCandle } from './replay';
import type {
  CompanyKey,
  FeeNettingCheck,
  HedgeTable,
  HolderStats,
  IssuerPlan,
  RefusalCheck,
  Source,
  WalletCheck,
} from './types';

/** Shapes of the committed files in data/. */

export interface SeriesFile {
  builtAt: string;
  note: string;
  series: Record<
    string,
    {
      source: Source;
      /** 00:00 UTC readings as [YYYY-MM-DD, usd], exactly as CoinGecko returned them */
      points: [string, number][];
      /** the extra point CoinGecko stamps with the fetch time */
      latest: [string, number] | null;
    }
  >;
}

export interface CandleFile {
  builtAt: string;
  note: string;
  sets: Record<
    string,
    {
      pool: string;
      name: string;
      dex: string;
      /** what one candle value measures */
      unit: string;
      source: Source;
      /** [unix seconds, open, high, low, close, volume in USD], newest first, as GeckoTerminal returned them */
      candles: RawCandle[];
    }
  >;
}

export interface LedgerFile {
  builtAt: string;
  base: LedgerBase;
  ladders: Ladders;
}

export interface HedgeFile {
  builtAt: string;
  tables: Record<CompanyKey, HedgeTable>;
}

export interface HoldersFile {
  builtAt: string;
  note: string;
  stats: Record<CompanyKey, HolderStats>;
}

export interface ChecksFile {
  builtAt: string;
  refusal: Record<CompanyKey, RefusalCheck>;
  feeNetting: Record<CompanyKey, FeeNettingCheck>;
  defaultWallet: { address: string; why: string; check: WalletCheck; sources: Source[] };
}

export interface IssuerPlanFile {
  builtAt: string;
  note: string;
  plans: Record<CompanyKey, IssuerPlan>;
  /** each version of the published steps this build has seen; the issuer keeps no history of its own */
  readings: PlanReading[];
}

export const seriesToPrices = (points: [string, number][]): [number, number][] =>
  points.map(([d, v]) => [Date.parse(`${d}T00:00:00Z`), v]);
