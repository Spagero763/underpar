import checksJson from '../../data/checks.json';
import seriesJson from '../../data/coingecko-series.json';
import hedgeJson from '../../data/hedge.json';
import holdersJson from '../../data/holders.json';
import planJson from '../../data/issuer-plan.json';
import ledgerJson from '../../data/ledger.json';
import metaJson from '../../data/meta.json';
import wrappersJson from '../../data/openai-wrappers.json';
import candlesJson from '../../data/pool-candles.json';
import replayAnthropicJson from '../../data/replay-anthropic.json';
import replaySpacexJson from '../../data/replay-spacex.json';
import type { CandleFile, ChecksFile, HedgeFile, HoldersFile, IssuerPlanFile, LedgerFile, SeriesFile } from './files';
import { composeLedger } from './ledger';
import type { CompanyKey, Ledger, ListingReplay, OpenAiWrappers, SnapshotMeta } from './types';

export const snapshotSeries = seriesJson as unknown as SeriesFile;
export const snapshotCandles = candlesJson as unknown as CandleFile;
export const snapshotLedgerFile = ledgerJson as unknown as LedgerFile;
export const snapshotHedge = hedgeJson as unknown as HedgeFile;
export const snapshotPlans = planJson as unknown as IssuerPlanFile;
export const snapshotHolders = holdersJson as unknown as HoldersFile;
export const snapshotChecks = checksJson as unknown as ChecksFile;
export const snapshotMeta = metaJson as unknown as SnapshotMeta;
export const snapshotWrappers = wrappersJson as unknown as OpenAiWrappers & { builtAt: string };

const replays: Record<CompanyKey, ListingReplay> = {
  anthropic: replayAnthropicJson as unknown as ListingReplay,
  spacex: replaySpacexJson as unknown as ListingReplay,
};

export const snapshotReplay = (company: CompanyKey): ListingReplay => replays[company];

export const SNAPSHOT_BUILT_AT: string = snapshotMeta.builtAt;
export const DEFAULT_WALLET: string = snapshotChecks.defaultWallet.address;

/** Quotes and mint terms are as of the snapshot; days to unlock count from `nowMs`. */
export function snapshotLedger(nowMs: number = Date.now()): Ledger {
  return composeLedger(snapshotLedgerFile.base, snapshotLedgerFile.ladders, nowMs);
}
