import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buyerOutcomes,
  checkRefusal,
  checkWallet,
  getHedgeTable,
  getHedgeTables,
  getIssuerPlan,
  getLadders,
  getLedger,
  getLedgerBase,
  getOpenAiWrappers,
  getReplay,
  holderOptions,
  REVALIDATE_SECONDS,
} from '../src/live';
import { DEFAULT_WALLET, SNAPSHOT_BUILT_AT, snapshotLedger } from '../src/snapshot';

describe('with live calls switched off', () => {
  beforeEach(() => {
    process.env.UNDERPAR_OFFLINE = '1';
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('the network must not be touched');
    }));
  });
  afterEach(() => {
    delete process.env.UNDERPAR_OFFLINE;
    vi.unstubAllGlobals();
  });

  it('serves the whole ledger from the snapshot and says so', async () => {
    const ledger = await getLedger();
    expect(ledger.origin).toBe('snapshot');
    expect(ledger.asOf).toBe(SNAPSHOT_BUILT_AT);
    expect(ledger.warnings.length).toBeGreaterThan(0);
    expect(ledger.data.rows.map((r) => r.company)).toEqual(['anthropic', 'spacex']);
    for (const row of ledger.data.rows) {
      expect(row.ladder).toHaveLength(8);
      expect(row.gapNow.underParPct).toBeGreaterThan(0);
      expect(row.planVsMarket).not.toBeNull();
      expect(row.issuerPowers.canPause).toBe(true);
      expect(row.sources.length).toBeGreaterThan(3);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('serves hedge venues, the refusal, the wallet check, wrappers, replays and the plan', async () => {
    const hedge = await getHedgeTables();
    expect(hedge.origin).toBe('snapshot');
    expect(hedge.data.anthropic.venues.length).toBeGreaterThan(40);
    expect((await getHedgeTable('spacex')).data.company).toBe('spacex');

    const refusal = await checkRefusal('anthropic');
    expect(refusal.origin).toBe('snapshot');
    expect(refusal.data.refused).toBe(true);

    const wallet = await checkWallet();
    expect(wallet.data.address).toBe(DEFAULT_WALLET);
    expect(wallet.data.holdings.length).toBeGreaterThan(0);
    expect(wallet.data.totalAtParUsd!).toBeGreaterThan(wallet.data.totalAtExitUsd!);

    expect(getOpenAiWrappers().data.series.length).toBeGreaterThan(150);
    expect(getReplay('spacex').data.daily.length).toBeGreaterThan(180);
    expect(getIssuerPlan('anthropic').data.unlockGroups).toHaveLength(6);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers honestly for an address it cannot read or cannot parse', async () => {
    const other = await checkWallet('32awXhx6GRcucCBEweyy6aiH8Vmk3iYbSVfCffvEyKjX');
    expect(other.origin).toBe('snapshot');
    expect(other.data.holdings).toEqual([]);
    expect(other.data.note).toMatch(/could not be read/);
    const bad = await checkWallet('not an address');
    expect(bad.data.valid).toBe(false);
  });
});

describe('when every upstream fails', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('falls back to the snapshot part by part and names what failed', async () => {
    const base = await getLedgerBase();
    expect(base.origin).toBe('snapshot');
    expect(base.warnings.some((w) => w.startsWith('Mint terms'))).toBe(true);
    expect(base.warnings.some((w) => w.startsWith('CoinGecko prices'))).toBe(true);
    expect(base.data.rows).toHaveLength(2);
    expect(base.data.rows[0]!.issuer).not.toBeNull();

    const ladders = await getLadders();
    expect(ladders.origin).toBe('snapshot');
    expect(ladders.data.rows[0]!.ladder).toHaveLength(8);

    expect((await getHedgeTables()).origin).toBe('snapshot');
    expect((await checkRefusal('spacex')).data.refused).toBe(true);
    expect((await checkWallet()).data.holdings.length).toBeGreaterThan(0);
  });
});

describe('what a buyer and a holder are shown', () => {
  const ledger = snapshotLedger(Date.parse(SNAPSHOT_BUILT_AT));

  it('gives a buyer the plan, the SpaceX path and no change, with the hedge priced by venue', async () => {
    process.env.UNDERPAR_OFFLINE = '1';
    const hedge = (await getHedgeTables()).data;
    delete process.env.UNDERPAR_OFFLINE;
    const set = buyerOutcomes(ledger, hedge, 'anthropic', 1000, false);
    const [plan, spacexPath, flat] = set.outcomes;
    const row = ledger.rows[0]!;
    const entry = row.ladder.find((p) => p.size === 'usd1000' && p.direction === 'buy')!.ratioOfPar;
    expect(set.input.entryRatioOfPar).toBe(entry);
    expect(plan!.netPts).toBeCloseTo((0.95 / entry - 1) * 100, 9);
    expect(plan!.netPts).toBeGreaterThan(spacexPath!.netPts);
    expect(spacexPath!.netPts).toBeGreaterThan(flat!.netPts);
    expect(flat!.netPts).toBeLessThan(0);
    expect(set.input.days).toBe(row.daysToFinalUnlock);
    expect(set.hedgeCosts.map((h) => h.venue)).toEqual(['Hyperliquid', 'Binance']);
    for (const h of set.hedgeCosts) expect(h.netPts).toBeCloseTo(plan!.netPts + (h.shortFundingAnnualPct * set.input.days) / 365, 9);
  });

  it('gives a holder three ways out, with the plan paying most and the sale least', () => {
    const o = holderOptions(ledger, 'anthropic', 48.19, 0.8)!;
    const by = Object.fromEntries(o.choices.map((c) => [c.key, c]));
    expect(by.convertAtPlanEnd!.netRatioOfPar).toBeCloseTo(0.95, 12);
    expect(by.restOrder!.netRatioOfPar).toBeCloseTo(0.792, 12);
    expect(by.sellNow!.netRatioOfPar).toBeLessThan(by.restOrder!.netRatioOfPar);
    expect(by.convertAtPlanEnd!.vsSellNowUsd).toBeGreaterThan(by.restOrder!.vsSellNowUsd);
    expect(o.restOrderFillableNow).toBe(false);
  });

  it('keeps the cache windows that hold CoinGecko use under the Demo plan', () => {
    const perDay = (seconds: number) => 86_400 / seconds;
    const coingecko = perDay(REVALIDATE_SECONDS.ledgerBase) * 4 + perDay(REVALIDATE_SECONDS.hedge) * 2;
    expect(coingecko * 31).toBeLessThanOrEqual(10_000 * 0.75);
    expect(REVALIDATE_SECONDS.ladders).toBeGreaterThanOrEqual(30);
    expect(REVALIDATE_SECONDS.ladders).toBeLessThanOrEqual(60);
  });
});
