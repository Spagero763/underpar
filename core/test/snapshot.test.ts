import { describe, expect, it } from 'vitest';
import { replayFromFiles } from '../src/build';
import { headlines } from '../src/headlines';
import { composeLedger } from '../src/ledger';
import { buildIssuerPlan } from '../src/plan';
import { COMPANIES, PAIRS, SPLITS } from '../src/registry';
import {
  snapshotCandles,
  snapshotChecks,
  snapshotHedge,
  snapshotHolders,
  snapshotLedgerFile,
  snapshotMeta,
  snapshotPlans,
  snapshotReplay,
  snapshotSeries,
  snapshotWrappers,
} from '../src/snapshot';
import type { Source } from '../src/types';

// Everything here is worked out again from the raw CoinGecko and GeckoTerminal responses in data/,
// with arithmetic written out in this file, so a mistake in src/ cannot agree with itself.

const END = '2026-12-14';
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const med = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

function series(id: string): Map<string, number> {
  const s = snapshotSeries.series[id];
  if (!s) throw new Error(`no series ${id}`);
  return new Map(s.points);
}

const antLocked = series('anthropic-prestocks-2');
const antX = series('anthropic-xstock');
const spxLockedRaw = series('spacex-prestocks-2');
const spxX = series('spacex-xstocks');
const spxBackpack = series('spacex-backpack-securities');

// CoinGecko left SpaceX's readings before the split in old tokens; the mint says the split took effect on 10 Jun 2026 04:30 UTC
const splitAt = SPLITS.spacex.effectiveAt * 1000;
const spxLocked = new Map([...spxLockedRaw].map(([d, v]) => [d, Date.parse(`${d}T00:00:00Z`) < splitAt ? v / 5 : v]));

const under = (locked: Map<string, number>, pub: Map<string, number>, d: string) => (1 - locked.get(d)! / pub.get(d)!) * 100;
const days = (locked: Map<string, number>, pub: Map<string, number>, from: string, to: string) =>
  [...locked.keys()].filter((d) => d >= from && d <= to && pub.has(d)).sort();
const monthMedian = (locked: Map<string, number>, pub: Map<string, number>, month: string) => {
  const d = days(locked, pub, `${month}-01`, `${month}-31`).filter((x) => x <= END);
  return { n: d.length, median: r1(med(d.map((x) => under(locked, pub, x)))) };
};
const hedged = (locked: Map<string, number>, pub: Map<string, number>, from: string, to: string) => {
  const l = (locked.get(to)! / locked.get(from)! - 1) * 100;
  const p = (pub.get(to)! / pub.get(from)! - 1) * 100;
  return { locked: l, pub: p, pts: l - p };
};

describe('split dates read from the mints', () => {
  it('puts the SpaceX split on 10 Jun 2026 and the Anthropic split on 5 Nov 2026', () => {
    expect(new Date(SPLITS.spacex.effectiveAt * 1000).toISOString()).toBe('2026-06-10T04:30:00.000Z');
    expect(new Date(SPLITS.anthropic.effectiveAt * 1000).toISOString()).toBe('2026-11-05T04:02:00.000Z');
  });

  it('finds the SpaceX series in old tokens on 10 Jun and per share on 11 Jun', () => {
    expect(r2(spxLockedRaw.get('2026-06-10')!)).toBeCloseTo(678.9, 1);
    expect(r2(spxLocked.get('2026-06-10')!)).toBe(135.78);
    expect(r2(spxLocked.get('2026-06-11')!)).toBe(142.49);
    expect(spxLockedRaw.get('2026-06-10')! / spxLockedRaw.get('2026-06-11')!).toBeGreaterThan(4);
  });

  it('finds the Anthropic series already per share across its split', () => {
    const ratio = antLocked.get('2026-11-04')! / antLocked.get('2026-11-06')!;
    expect(ratio).toBeGreaterThan(0.5);
    expect(ratio).toBeLessThan(2);
  });
});

describe('Anthropic listing, 19 Nov 2026', () => {
  it('fell from 96.38 to 85.50 to 54.19 at midnight UTC on 18, 19 and 20 Nov', () => {
    expect(r2(antLocked.get('2026-11-18')!)).toBe(96.38);
    expect(r2(antLocked.get('2026-11-19')!)).toBe(85.5);
    expect(r2(antLocked.get('2026-11-20')!)).toBe(54.19);
    expect(r1((antLocked.get('2026-11-20')! / antLocked.get('2026-11-19')! - 1) * 100)).toBe(-36.6);
  });

  it('stood 17.3% under the share before the session and 42.4% under a day later', () => {
    expect(r1(under(antLocked, antX, '2026-11-19'))).toBe(17.3);
    expect(r1(under(antLocked, antX, '2026-11-20'))).toBe(42.4);
    expect(antX.has('2026-11-18')).toBe(false);
  });

  it('has a median gap of 29.5% in November and 33.2% in December to the 14th', () => {
    expect(monthMedian(antLocked, antX, '2026-11')).toEqual({ n: 12, median: 29.5 });
    expect(monthMedian(antLocked, antX, '2026-12')).toEqual({ n: 14, median: 33.2 });
  });

  it('lost ground for a hedged holder on 10 of 11 start days', () => {
    const starts = days(antLocked, antX, '2026-11-20', '2026-11-30');
    const pts = starts.map((d) => hedged(antLocked, antX, d, END).pts);
    expect(starts).toHaveLength(11);
    expect(r1(Math.min(...pts))).toBe(-12.1);
    expect(r1(med(pts))).toBe(-7.5);
    expect(r1(Math.max(...pts))).toBe(19.9);
    expect(pts.filter((p) => p > 0)).toHaveLength(1);
  });
});

describe('SpaceX listing, 12 Jun 2026', () => {
  it('stood 19.2% under before the session and 35.3% under a day later', () => {
    expect(r1(under(spxLocked, spxX, '2026-06-12'))).toBe(19.2);
    expect(r1(under(spxLocked, spxX, '2026-06-13'))).toBe(35.3);
  });

  it('narrowed month by month', () => {
    const want: [string, number][] = [['2026-06', 33.1], ['2026-07', 28.5], ['2026-08', 24.8], ['2026-09', 21.3], ['2026-10', 19.6], ['2026-11', 20.1], ['2026-12', 16.7]];
    for (const [month, median] of want) expect([month, monthMedian(spxLocked, spxX, month).median]).toEqual([month, median]);
  });

  it('was still 17.1% under on 14 Dec 2026, two days after the first unlock', () => {
    expect(r1(under(spxLocked, spxX, '2026-12-08'))).toBe(17.6);
    expect(r1(under(spxLocked, spxX, '2026-12-12'))).toBe(16.1);
    expect(r1(under(spxLocked, spxX, END))).toBe(17.1);
  });

  it('paid a hedged holder between 7.1 and 25.4 points depending on the start day', () => {
    const starts = days(spxLocked, spxX, '2026-06-13', '2026-06-30');
    const pts = starts.map((d) => hedged(spxLocked, spxX, d, END).pts);
    expect(starts).toHaveLength(18);
    expect(r1(Math.min(...pts))).toBe(7.1);
    expect(r1(med(pts))).toBe(20.4);
    expect(r1(Math.max(...pts))).toBe(25.4);
    expect(pts.every((p) => p > 0)).toBe(true);
  });

  it('gives 18.2 points for the single start day the brief used, from +3.7% and -14.5%', () => {
    const h = hedged(spxLocked, spxX, '2026-06-15', END);
    expect(r1(h.pts)).toBe(18.2);
    expect(r1(h.locked)).toBe(3.7);
    expect(r1(h.pub)).toBe(-14.5);
  });

  it('reads the same against the Backpack share token as against the xStock', () => {
    const both = days(spxX, spxBackpack, '2026-06-12', END);
    const diffs = both.map((d) => Math.abs(spxBackpack.get(d)! / spxX.get(d)! - 1) * 100);
    expect(both.length).toBeGreaterThan(180);
    expect(Math.max(...diffs)).toBeLessThan(0.5);
    expect(med(diffs)).toBeLessThan(0.1);
  });
});

describe('committed replays', () => {
  it('rebuilds the Anthropic replay from the raw series and candles', () => {
    expect(plain(replayFromFiles('anthropic', snapshotSeries, snapshotCandles))).toEqual(plain(snapshotReplay('anthropic')));
  });

  it('rebuilds the SpaceX replay from the raw series and candles', () => {
    expect(plain(replayFromFiles('spacex', snapshotSeries, snapshotCandles))).toEqual(plain(snapshotReplay('spacex')));
  });

  it('carries intraday candles through both listing days', () => {
    for (const [c, day] of [['anthropic', '2026-11-19'], ['spacex', '2026-06-12']] as const) {
      const intraday = snapshotReplay(c).intraday!;
      const from = Date.parse(`${day}T00:00:00Z`) / 1000;
      const inDay = intraday.points.filter((p) => p.t >= from && p.t < from + 86_400);
      expect(intraday.intervalMin).toBe(15);
      expect(inDay.length).toBeGreaterThan(80);
      expect(inDay.some((p) => p.underParPct !== null)).toBe(true);
      expect(intraday.points.every((p) => p.lockedUsd !== null && p.lockedUsd > 20 && p.lockedUsd < 300)).toBe(true);
    }
  });

  it('publishes no single hedged figure', () => {
    for (const c of COMPANIES) expect(snapshotReplay(c)).not.toHaveProperty('hedged');
    const keys = snapshotMeta.headlines.filter((h) => h.key.includes('hedged')).map((h) => h.key);
    expect(keys.every((k) => /\.hedged\.(median|min|max|positiveStarts)$/.test(k))).toBe(true);
    expect(keys).toHaveLength(8);
  });
});

describe('the issuer plan', () => {
  const poolClose = (c: 'anthropic' | 'spacex') => {
    const set = snapshotCandles.sets[c === 'anthropic' ? 'anthropicPoolDaily' : 'spacexPoolDaily']!;
    // the Anthropic pool is quoted in raw locked tokens per share, the SpaceX pool the other way round
    return new Map(
      set.candles.map(([t, , , , close]) => {
        const publicPerRaw = c === 'anthropic' ? 1 / close : close;
        const ratio = publicPerRaw / (c === 'anthropic' ? 10 : 5);
        return [new Date(t * 1000).toISOString().slice(0, 10), (1 - ratio) * 100];
      }),
    );
  };

  it('states a 5% conversion cost in words found on the issuer page', () => {
    for (const c of COMPANIES) {
      const plan = snapshotPlans.plans[c];
      const cost = plan.quotes.find((q) => q.key === 'cost')!;
      expect(cost.text).toContain('Converting costs 5% on top of the discount, inclusive of the transfer fee and pool fee.');
      expect(plan.quotes.every((q) => q.verified)).toBe(true);
      expect(plan.quotes.every((q) => q.source.url.startsWith('https://prestocks.com/'))).toBe(true);
      expect(plan.conversionCostPct).toBe(5);
      expect(plan.netRatioAtPlanEnd).toBe(0.95);
    }
  });

  it('carries six Anthropic unlock groups that add up to the whole backing', () => {
    const groups = snapshotPlans.plans.anthropic.unlockGroups;
    expect(groups.map((g) => [g.date, g.backingPct])).toEqual([
      ['2027-01-15', 12],
      ['2027-02-12', 14],
      ['2027-03-01', 22],
      ['2027-03-29', 19],
      ['2027-04-26', 19],
      ['2027-05-27', 14],
    ]);
    expect(groups.reduce((s, g) => s + g.backingPct!, 0)).toBe(100);
    const why = snapshotPlans.plans.anthropic.quotes.find((q) => q.key === 'whyContinues')!.text;
    for (const d of ['15 January 2027', '12 February 2027', '1 March 2027', '29 March 2027', '26 April 2027', '27 May 2027']) expect(why).toContain(d);
    expect(snapshotPlans.plans.spacex.unlockGroups.map((g) => [g.date, g.backingPct])).toEqual([['2026-12-12', 67], ['2027-02-02', 33]]);
  });

  it('steps every 21 days from each listing and ends at zero', () => {
    for (const c of COMPANIES) {
      const plan = snapshotPlans.plans[c];
      const later = plan.steps.slice(1).map((s) => Date.parse(s.date));
      expect(plan.stepSpacingDays).toBe(21);
      expect(later.slice(1).every((t, i) => t - later[i]! === 21 * 86_400_000)).toBe(true);
      expect((later[0]! - Date.parse(PAIRS[c].listingDate)) % (21 * 86_400_000)).toBe(0);
      expect(plan.steps.at(-1)!.markDiscountPct).toBe(0);
      expect(plan.zeroDate).toBe(plan.steps.at(-1)!.date);
      expect(plan.steps.every((s, i) => i === 0 || s.markDiscountPct < plan.steps[i - 1]!.markDiscountPct)).toBe(true);
    }
  });

  it('found SpaceX trading inside its plan on every close from 27 Nov to 13 Dec 2026', () => {
    const first = snapshotPlans.readings.find((r) => r.company === 'spacex')!;
    expect(first.steps[0]!.markDiscountPct).toBe(14.6);
    const close = poolClose('spacex');
    const span = [...close.keys()].filter((d) => d >= '2026-11-27' && d <= '2026-12-13').sort();
    const gaps = span.map((d) => close.get(d)! - (14.6 + 5));
    expect(span).toHaveLength(17);
    expect(gaps.every((g) => g < 0)).toBe(true);
    expect(r1(Math.min(...gaps))).toBe(-4.3);
    expect(r1(Math.max(...gaps))).toBe(-1.9);
  });

  it('found Anthropic trading below its plan price on every close from 10 to 13 Dec 2026', () => {
    const first = snapshotPlans.readings.find((r) => r.company === 'anthropic')!;
    expect(first.steps[0]!.markDiscountPct).toBe(27.1);
    const close = poolClose('anthropic');
    const span = [...close.keys()].filter((d) => d >= '2026-12-10' && d <= '2026-12-13').sort();
    expect(span).toHaveLength(4);
    expect(span.every((d) => close.get(d)! - (27.1 + 5) > 1)).toBe(true);
  });

  it('rebuilds the plan and its track from the ledger, the replay and the readings', () => {
    for (const c of COMPANIES) {
      const schedule = snapshotLedgerFile.base.rows.find((r) => r.company === c)!.issuer!;
      const plan = snapshotPlans.plans[c];
      expect(plain(buildIssuerPlan(PAIRS[c], schedule, snapshotReplay(c).poolDaily, plan.quotes, snapshotPlans.readings))).toEqual(plain(plan));
    }
  });
});

describe('the ledger', () => {
  const ledger = composeLedger(snapshotLedgerFile.base, snapshotLedgerFile.ladders, Date.parse(snapshotLedgerFile.builtAt));

  it('derives every quoted ratio from the raw amounts and the mint terms', () => {
    for (const row of ledger.rows) {
      expect(row.locked.multiplierNow).toBe(row.company === 'anthropic' ? 10 : 5);
      expect(row.locked.transferFeeBpsNow).toBe(100);
      expect(row.ladder).toHaveLength(8);
      for (const p of row.ladder) {
        const lockedRaw = Number(p.direction === 'sell' ? p.inRaw : p.outRaw);
        const publicRaw = Number(p.direction === 'sell' ? p.outRaw : p.inRaw);
        const ratio = publicRaw / 1e6 / ((lockedRaw / 1e9) * row.locked.multiplierNow);
        expect(p.ratioOfPar).toBeCloseTo(ratio, 9);
        expect(p.underParPct).toBeCloseTo((1 - ratio) * 100, 7);
        expect(p.inMint).toBe(p.direction === 'sell' ? row.pair.locked.mint : row.pair.publicShare.mint);
      }
      expect(row.gapNow.underParPct).toBeGreaterThan(5);
      expect(row.gapNow.underParPct).toBeLessThan(60);
    }
  });

  it('splits the executable gap into the mark, the 5% cost and the rest', () => {
    for (const row of ledger.rows) {
      const p = row.planVsMarket!;
      expect(p.markDiscountPct).toBe(row.issuer!.steps[0]!.markDiscountPct);
      expect(p.markDiscountPct + 5 + p.marketMinusPlanPts).toBeCloseTo(row.gapNow.underParPct, 9);
      const n = snapshotChecks.feeNetting[row.company];
      expect(row.poolGap!.ratioOfPar).toBeCloseTo(row.pool.spotRatioOfPar! * 0.99 * (1 - row.pool.feeBps! / 10_000), 12);
      // a quote forced through the conversion pool alone lands on the same figure
      expect(Math.abs(row.poolGap!.ratioOfPar - n.sellQuoted)).toBeLessThan(0.0002);
      expect(p.markDiscountPct + 5 + p.poolMinusPlanPts!).toBeCloseTo(row.poolGap!.underParPct, 9);
      // no route can pay a seller less than the conversion pool does
      expect(row.gapNow.ratioOfPar).toBeGreaterThanOrEqual(row.poolGap!.ratioOfPar - 0.0002);
      expect(row.daysToFinalUnlock).toBe(Math.ceil((Date.parse(row.issuer!.zeroDate!) - Date.parse(snapshotLedgerFile.builtAt)) / 86_400_000));
    }
  });

  it('shows the Jupiter quote already net of the 1% transfer fee, both ways', () => {
    for (const c of COMPANIES) {
      const n = snapshotChecks.feeNetting[c];
      const keep = 0.99 * (1 - n.poolFeeBps / 10_000);
      expect(n.transferFeeBps).toBe(100);
      expect(n.sellIfNetted).toBeCloseTo(n.spotRatioOfPar * keep, 9);
      expect(n.buyIfNetted).toBeCloseTo(n.spotRatioOfPar / keep, 9);
      expect(Math.abs(n.sellQuoted - n.sellIfNetted)).toBeLessThan(Math.abs(n.sellQuoted - n.sellIfNotNetted) / 20);
      expect(Math.abs(n.buyQuoted - n.buyIfNetted)).toBeLessThan(Math.abs(n.buyQuoted - n.buyIfNotNetted) / 20);
      expect(n.nets).toBe(true);
    }
  });

  it('costs two transfer fees and two pool fees to buy and sell straight back through the conversion pool', () => {
    for (const c of COMPANIES) {
      const n = snapshotChecks.feeNetting[c];
      expect((1 - n.sellQuoted / n.buyQuoted) * 100).toBeGreaterThan(1.99);
      expect((1 - n.sellQuoted / n.buyQuoted) * 100).toBeLessThan(2.1);
    }
    for (const row of ledger.rows) {
      for (const rt of row.roundTrip) {
        const buy = row.ladder.find((p) => p.size === rt.size && p.direction === 'buy')!;
        const sell = row.ladder.find((p) => p.size === rt.size && p.direction === 'sell')!;
        expect(rt.costPct).toBeCloseTo((1 - sell.ratioOfPar / buy.ratioOfPar) * 100, 9);
        expect(rt.transferFeePct).toBeCloseTo(1.99, 9);
        expect(rt.costPct).toBeGreaterThan(0);
        expect(rt.costPct).toBeLessThan(8);
        // through the conversion pool alone the two transfer fees are the floor
        if (buy.singlePool && sell.singlePool) expect(rt.costPct).toBeGreaterThan(1.99);
      }
    }
  });

  it('records the Jupiter refusal in Jupiter\'s own words, beside a control that was accepted', () => {
    for (const c of COMPANIES) {
      const r = snapshotChecks.refusal[c];
      expect(r.refused).toBe(true);
      expect(r.message).toContain(`Mint ${PAIRS[c].locked.mint} has transfer fee`);
      expect(r.control).toEqual({ accepted: true, httpStatus: 200, hasTransaction: true });
      expect(r.makerUsed).toBe('1nc1nerator11111111111111111111111111111111');
    }
  });

  it('values the default wallet from its balances and the quotes', () => {
    const w = snapshotChecks.defaultWallet.check;
    expect(w.valid).toBe(true);
    expect(w.holdings.length).toBeGreaterThan(0);
    for (const h of w.holdings) {
      const mult = h.company === 'anthropic' ? 10 : 5;
      expect(h.shareEq).toBeCloseTo((Number(h.raw) / 1e9) * mult, 8);
      expect(h.valueAtParUsd).toBeCloseTo(h.shareEq * h.publicUsdPerShare!, 6);
      expect(h.valueAtExitUsd).toBeCloseTo(h.shareEq * h.exitRatioOfPar! * h.publicUsdPerShare!, 6);
      expect(h.differenceUsd).toBeCloseTo(h.valueAtParUsd! - h.valueAtExitUsd!, 6);
    }
    expect(w.totalAtParUsd).toBeCloseTo(w.holdings.reduce((s, h) => s + h.valueAtParUsd!, 0), 6);
  });
});

describe('hedge venues, holders and wrappers', () => {
  it('adds up open interest from the venue rows', () => {
    for (const c of COMPANIES) {
      const t = snapshotHedge.tables[c];
      const oi = (rows: typeof t.venues) => rows.reduce((s, v) => s + (v.openInterestUsd ?? 0), 0);
      expect(t.venueCount).toBe(t.venues.length);
      expect(t.venueCount).toBeGreaterThan(40);
      expect(t.totalOpenInterestUsd).toBeCloseTo(oi(t.venues), 2);
      expect(t.solanaOpenInterestUsd).toBeCloseTo(oi(t.venues.filter((v) => v.isSolana)), 2);
      expect(t.venues.filter((v) => v.isSolana).length).toBeGreaterThanOrEqual(3);
      expect(t.solanaOpenInterestUsd / t.totalOpenInterestUsd).toBeLessThan(0.01);
      for (const f of t.fundingByVenue) {
        expect(f.annualisedPct).toBeCloseTo(f.meanHourlyPct * 24 * 365, 9);
        expect(f.hours).toBe(f.periods * f.intervalHours);
        expect(f.hours).toBeGreaterThan(400);
      }
      expect(t.fundingByVenue.map((f) => f.venue)).toEqual(['Hyperliquid', 'Binance']);
    }
  });

  it('counts far fewer real holders than token accounts', () => {
    for (const c of COMPANIES) {
      const h = snapshotHolders.stats[c];
      const usd = Object.fromEntries(h.ownersByUsd.map((x) => [x.minUsd, x.owners]));
      expect(h.ownersWithBalance).toBeLessThanOrEqual(h.accountsWithBalance);
      expect(h.accountsWithBalance).toBeLessThanOrEqual(h.tokenAccounts);
      expect(usd[1]!).toBeGreaterThan(usd[100]!);
      expect(usd[100]!).toBeGreaterThan(usd[1000]!);
      expect(usd[1000]!).toBeGreaterThan(usd[10000]!);
      expect(usd[100]! / h.ownersWithBalance).toBeLessThan(0.1);
      expect(h.top10Pct).toBeGreaterThan(40);
    }
    expect(snapshotHolders.stats.anthropic.ownersWithBalance).toBeGreaterThan(100_000);
  });

  it('finds a median spread of 31.6% between OpenAI wrappers over 171 days', () => {
    const ids = ['openai-prestocks-2', 'openai-republic-pre-ipo', 'openai-tessera-pre-ipo', 'openai-ondo-private-market-note', 'openai-gate-pre-ipo'];
    const byDay = new Map<string, number[]>();
    for (const id of ids) for (const [d, v] of series(id)) if (v > 0 && d <= END) byDay.set(d, [...(byDay.get(d) ?? []), v]);
    const spreads = [...byDay.values()].filter((v) => v.length >= 3).map((v) => (Math.max(...v) / Math.min(...v) - 1) * 100);
    expect(spreads).toHaveLength(171);
    expect(r1(med(spreads))).toBe(31.6);
    expect(snapshotWrappers.wrappers).toHaveLength(5);
  });
});

describe('headlines and sources', () => {
  it('regenerates meta.json from the other files', () => {
    const ledger = composeLedger(snapshotLedgerFile.base, snapshotLedgerFile.ladders, Date.parse(snapshotMeta.builtAt));
    const again = headlines({
      replays: { anthropic: snapshotReplay('anthropic'), spacex: snapshotReplay('spacex') },
      ledger,
      hedge: snapshotHedge,
      wrappers: snapshotWrappers,
      holders: snapshotHolders,
      checks: snapshotChecks,
      plans: snapshotPlans,
    });
    expect(plain(again)).toEqual(plain(snapshotMeta.headlines));
  });

  it('gives every figure a source with a web address and a read time, and no key in any address', () => {
    const found: Source[] = [];
    const walk = (v: unknown) => {
      if (Array.isArray(v)) return v.forEach(walk);
      if (v === null || typeof v !== 'object') return;
      const o = v as Record<string, unknown>;
      if (typeof o.label === 'string' && 'url' in o && 'fetchedAt' in o) found.push(o as unknown as Source);
      Object.values(o).forEach(walk);
    };
    const files = [snapshotSeries, snapshotCandles, snapshotLedgerFile, snapshotHedge, snapshotHolders, snapshotChecks, snapshotPlans, snapshotWrappers, snapshotMeta, snapshotReplay('anthropic'), snapshotReplay('spacex')];
    files.forEach(walk);
    expect(found.length).toBeGreaterThan(200);
    for (const s of found) {
      expect(typeof s.url).toBe('string');
      expect(s.url).toMatch(/^https:\/\//);
      expect(Number.isNaN(Date.parse(s.fetchedAt))).toBe(false);
      expect(s.url).not.toMatch(/api[_-]?key|x_cg_|token=/i);
      if (s.body !== undefined) expect(typeof s.body).toBe('string');
    }
    for (const h of snapshotMeta.headlines) expect(h.sources.length).toBeGreaterThan(0);
  });

  it('keeps long dashes out of the committed data', () => {
    const text = JSON.stringify([snapshotLedgerFile, snapshotHedge, snapshotChecks, snapshotPlans, snapshotWrappers, snapshotMeta, snapshotHolders]);
    expect(text).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  });
});
