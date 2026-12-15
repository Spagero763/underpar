import "server-only";
import { unstable_cache } from "next/cache";
import type {
  CompanyKey,
  HedgeTable,
  IssuerPlan,
  Ledger,
  ListingReplay,
  Live,
  OpenAiWrappers,
  RefusalCheck,
  SnapshotMeta,
  WalletCheck,
} from "@underpar/core/types";
import {
  checkRefusal,
  checkWallet,
  composeLive,
  getHedgeTables,
  getLadders,
  getLedgerBase,
  getOpenAiWrappers,
  REVALIDATE_SECONDS,
} from "@underpar/core/live";
import {
  SNAPSHOT_BUILT_AT,
  snapshotChecks,
  snapshotHedge as hedgeFile,
  snapshotHolders,
  snapshotLedger as ledgerAt,
  snapshotMeta as metaFile,
  snapshotPlans,
  snapshotReplay,
} from "@underpar/core/snapshot";

interface Entry {
  at: number;
  value: Promise<unknown>;
}

const memo = new Map<string, Entry>();
const FAILURE_HELD_MS = 3000;

/** One upstream read per window per server instance, shared by concurrent requests. */
export function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  const now = Date.now();
  if (hit && now - hit.at < ttlSeconds * 1000) return hit.value as Promise<T>;
  const entry: Entry = { at: now, value: Promise.resolve() };
  entry.value = load().catch((e) => {
    // a failed read is kept for a moment, so a throttled upstream is not asked again by every waiting request
    entry.at = Date.now() - ttlSeconds * 1000 + Math.min(ttlSeconds * 1000, FAILURE_HELD_MS);
    throw e;
  });
  const value = entry.value as Promise<T>;
  memo.set(key, entry);
  if (memo.size > 400) {
    for (const [k, v] of memo) {
      if (now - v.at > 3_600_000) memo.delete(k);
    }
  }
  return value;
}

export const WINDOW = REVALIDATE_SECONDS;
export { SNAPSHOT_BUILT_AT };

function saved<T>(data: T, sources: Live<T>["sources"], asOf = SNAPSHOT_BUILT_AT): Live<T> {
  return { data, origin: "snapshot", asOf, sources, warnings: [] };
}

export function snapshotLedger(): Live<Ledger> {
  const ledger = ledgerAt();
  return saved(ledger, ledger.rows.flatMap((r) => r.sources));
}

export function snapshotReplays(): Record<CompanyKey, ListingReplay> {
  return { anthropic: snapshotReplay("anthropic"), spacex: snapshotReplay("spacex") };
}

export function snapshotHedge(): Live<Record<CompanyKey, HedgeTable>> {
  const t = hedgeFile.tables;
  return saved(t, [...t.anthropic.sources, ...t.spacex.sources], hedgeFile.builtAt);
}

export function snapshotRefusal(): Record<CompanyKey, Live<RefusalCheck>> {
  const r = snapshotChecks.refusal;
  return {
    anthropic: saved(r.anthropic, [r.anthropic.source], r.anthropic.source.fetchedAt),
    spacex: saved(r.spacex, [r.spacex.source], r.spacex.source.fetchedAt),
  };
}

export function snapshotWrappers(): Live<OpenAiWrappers> {
  return getOpenAiWrappers();
}

export function snapshotPlan(company: CompanyKey): IssuerPlan {
  return snapshotPlans.plans[company];
}

export function snapshotMeta(): SnapshotMeta {
  return metaFile;
}

export function snapshotExtras() {
  return {
    feeNetting: snapshotChecks.feeNetting,
    holders: snapshotHolders.stats,
  };
}

class Fallback extends Error {
  constructor(readonly value: unknown) {
    super("fallback");
  }
}

/**
 * A read kept in Next's data cache, which outlives the server instance. A cold start then reuses
 * the last reading instead of spending CoinGecko calls. A reading that fell back to the snapshot
 * is never stored there: it is held in memory for five minutes and then tried again.
 */
function persistent<T extends { origin: "live" | "snapshot" }>(key: string, seconds: number, load: () => Promise<T>): () => Promise<T> {
  const stored = unstable_cache(
    async () => {
      const value = await load();
      if (value.origin !== "live") throw new Fallback(value);
      return value;
    },
    [key],
    { revalidate: seconds },
  );
  let held: { at: number; value: T } | null = null;
  return async () => {
    // With live calls switched off, a reading kept from an earlier run must not stand in for the snapshot.
    if (process.env.UNDERPAR_OFFLINE === "1") return load();
    if (held && Date.now() - held.at < 300_000) return held.value;
    try {
      const value = await stored();
      held = null;
      return value;
    } catch (e) {
      if (!(e instanceof Fallback)) throw e;
      held = { at: Date.now(), value: e.value as T };
      return held.value;
    }
  };
}

const ledgerBase = persistent("underpar:ledger-base:v1", WINDOW.ledgerBase, getLedgerBase);
const hedgeTables = persistent("underpar:hedge:v1", WINDOW.hedge, getHedgeTables);

export async function liveLedger(): Promise<Live<Ledger>> {
  const [base, ladders] = await Promise.all([ledgerBase(), cached("ladders", WINDOW.ladders, getLadders)]);
  // The status line under the ledger is about the quotes, so it follows where the quotes came from.
  return { ...composeLive(base, ladders), origin: ladders.origin };
}

export function liveHedge(): Promise<Live<Record<CompanyKey, HedgeTable>>> {
  return hedgeTables();
}

export function liveRefusal(company: CompanyKey): Promise<Live<RefusalCheck>> {
  return cached(`refusal:${company}`, WINDOW.refusal, () => checkRefusal(company));
}

export async function liveWrappers(): Promise<Live<OpenAiWrappers>> {
  return getOpenAiWrappers(await ledgerBase());
}

export function liveWallet(address: string): Promise<Live<WalletCheck>> {
  return cached(`wallet:${address}`, WINDOW.wallet, () => checkWallet(address));
}

export function isCompany(v: string | null | undefined): v is CompanyKey {
  return v === "anthropic" || v === "spacex";
}
