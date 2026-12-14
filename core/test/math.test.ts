import { describe, expect, it } from 'vitest';
import {
  buildDaily,
  daysUntil,
  feeBpsAtEpoch,
  formatDay,
  gapFromQuote,
  hedgedResult,
  holderChoices,
  median,
  midnightPoints,
  monthlyMedians,
  multiplierAt,
  netOfTransferFeeRaw,
  outcomes,
  poolExitCostPct,
  rawFromShareEq,
  roundTrip,
  shareEqFromRaw,
  summariseFunding,
  transferFeeRaw,
  underParFromPrices,
  underParPct,
  wrapperSpread,
} from '../src/math';
import { withCost } from '../src/ledger';
import { markIntervals, planTrack, planVsMarket, stepGrid, trackSummary } from '../src/plan';
import type { FundingHistory, IssuerSchedule, LadderPoint, Source } from '../src/types';

const src: Source = { label: 'test', url: 'https://example.org', fetchedAt: '2026-12-14T00:00:00.000Z' };
const DAY = 86_400_000;
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);

describe('share-equivalents', () => {
  it('applies the multiplier in force', () => {
    const m = { multiplier: 1, newMultiplier: 10, newMultiplierEffectiveAt: 1793851320 };
    expect(multiplierAt(m, 1793851319)).toBe(1);
    expect(multiplierAt(m, 1793851320)).toBe(10);
  });

  it('turns raw units into share-equivalents and back', () => {
    expect(shareEqFromRaw('5015365334013', 9, 10)).toBeCloseTo(50153.65334013, 6);
    expect(shareEqFromRaw(100000000n, 9, 10)).toBe(1);
    expect(rawFromShareEq(1, 9, 10)).toBe(100000000n);
    expect(rawFromShareEq(1, 9, 5)).toBe(200000000n);
    expect(rawFromShareEq(0.845139035, 9, 5)).toBe(169027807n);
  });

  it('keeps precision on a supply larger than a double holds exactly', () => {
    expect(shareEqFromRaw('18446744073709551615', 9, 1)).toBeCloseTo(18446744073.709553, 3);
  });

  it('refuses a negative amount', () => {
    expect(() => rawFromShareEq(-1, 9, 10)).toThrow();
  });
});

describe('transfer fee', () => {
  const older = { epoch: 1048, bps: 500, maximumFeeRaw: '18446744073709551615' };
  const newer = { epoch: 1050, bps: 100, maximumFeeRaw: '18446744073709551615' };

  it('uses the newer tier once its epoch is reached', () => {
    expect(feeBpsAtEpoch(older, newer, 1049)).toBe(500);
    expect(feeBpsAtEpoch(older, newer, 1050)).toBe(100);
    expect(feeBpsAtEpoch(older, newer, 1114)).toBe(100);
    expect(feeBpsAtEpoch(null, null, 1114)).toBe(0);
  });

  it('rounds the fee up, as the token program does', () => {
    expect(transferFeeRaw(100000000n, 100)).toBe(1000000n);
    expect(transferFeeRaw(1n, 100)).toBe(1n);
    expect(transferFeeRaw(101n, 100)).toBe(2n);
    expect(transferFeeRaw(0n, 100)).toBe(0n);
    expect(transferFeeRaw(10n ** 12n, 100, 5n)).toBe(5n);
    expect(netOfTransferFeeRaw(100000000n, 100)).toBe(99000000n);
  });
});

describe('gap from a quote', () => {
  const locked = { decimals: 9, multiplier: 10 };
  const pub = { decimals: 6, multiplier: 1 };

  it('reads a sale of one share-equivalent', () => {
    const g = gapFromQuote('sell', '100000000', '659372', locked, pub);
    expect(g.lockedShareEq).toBe(1);
    expect(g.ratioOfPar).toBeCloseTo(0.659372, 9);
    expect(g.underParPct).toBeCloseTo(34.0628, 6);
  });

  it('reads a purchase with one public share', () => {
    const g = gapFromQuote('buy', '1000000', '148611547', locked, pub);
    expect(g.publicShares).toBe(1);
    expect(g.lockedShareEq).toBeCloseTo(1.48611547, 8);
    expect(g.ratioOfPar).toBeCloseTo(0.6728952, 6);
  });

  it('is positive below par and negative above', () => {
    expect(underParPct(0.83)).toBeCloseTo(17, 9);
    expect(underParPct(1.02)).toBeCloseTo(-2, 9);
    expect(underParFromPrices(54.19, 94.08)).toBeCloseTo(42.4, 1);
  });
});

describe('daily series', () => {
  it('keeps only midnight readings', () => {
    expect(midnightPoints([[t('2026-12-13'), 1], [t('2026-12-14'), 2], [t('2026-12-14') + 7_000_000, 3]])).toHaveLength(2);
  });

  it('divides readings before the split when the source did not', () => {
    const split = { effectiveAt: 1781065800, multiplier: 5, sourceRestated: false };
    const daily = buildDaily(
      [[t('2026-06-10'), 678.9], [t('2026-06-11'), 142.49], [t('2026-06-12'), 141.34]],
      [[t('2026-06-12'), 175]],
      split,
    );
    expect(daily[0]).toMatchObject({ date: '2026-06-10', restated: true, publicUsd: null, underParPct: null });
    expect(daily[0]!.lockedUsd).toBeCloseTo(135.78, 6);
    expect(daily[1]).toMatchObject({ lockedUsd: 142.49, restated: false });
    expect(daily[2]!.underParPct).toBeCloseTo((1 - 141.34 / 175) * 100, 9);
  });

  it('leaves a restated source alone', () => {
    const daily = buildDaily([[t('2026-11-01'), 90]], [], { effectiveAt: 1793851320, multiplier: 10, sourceRestated: true });
    expect(daily[0]).toMatchObject({ lockedUsd: 90, restated: false });
  });

  it('takes the median of each month', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(() => median([])).toThrow();
    const mk = (date: string, under: number | null) => ({ date, t: t(date), lockedUsd: 1, publicUsd: under === null ? null : 1, underParPct: under, restated: false });
    const m = monthlyMedians([mk('2026-06-29', 30), mk('2026-06-30', 34), mk('2026-07-01', 28), mk('2026-07-02', null)]);
    expect(m).toEqual([
      { month: '2026-06', label: 'Jun 2026', days: 2, medianUnderParPct: 32, minUnderParPct: 30, maxUnderParPct: 34 },
      { month: '2026-07', label: 'Jul 2026', days: 1, medianUnderParPct: 28, minUnderParPct: 28, maxUnderParPct: 28 },
    ]);
  });

  it('writes dates the way the site shows them', () => {
    expect(formatDay('2026-11-19')).toBe('19 Nov 2026');
    expect(formatDay('2027-02-02')).toBe('2 Feb 2027');
  });

  it('counts whole days to a date and never goes negative', () => {
    expect(daysUntil('2027-05-27', Date.parse('2026-12-14T04:55:00Z'))).toBe(164);
    expect(daysUntil('2026-12-14', Date.parse('2026-12-14T00:00:00Z'))).toBe(0);
    expect(daysUntil('2026-12-01', Date.parse('2026-12-14T00:00:00Z'))).toBe(0);
  });
});

describe('hedged result', () => {
  const mk = (date: string, lockedUsd: number, publicUsd: number | null) => ({
    date,
    t: t(date),
    lockedUsd,
    publicUsd,
    underParPct: publicUsd === null ? null : underParFromPrices(lockedUsd, publicUsd),
    restated: false,
  });
  const daily = [mk('2026-06-11', 140, null), mk('2026-06-15', 100, 150), mk('2026-12-14', 110, 120)];

  it('is the locked return less the public return', () => {
    const h = hedgedResult(daily, '2026-06-15', '2026-12-14', 'xstock');
    expect(h.lockedReturnPct).toBeCloseTo(10, 9);
    expect(h.publicReturnPct).toBeCloseTo(-20, 9);
    expect(h.hedgedPts).toBeCloseTo(30, 9);
    expect(h.days).toBe(182);
  });

  it('refuses a day with no public price', () => {
    expect(() => hedgedResult(daily, '2026-06-11', '2026-12-14', 'xstock')).toThrow(/2026-06-11/);
  });
});

describe('buyer outcomes', () => {
  const input = {
    sizeUsd: 1000,
    entryRatioOfPar: 0.6729,
    days: 164,
    hedged: false,
    shortFundingAnnualPct: -9.1,
    conversionCostPct: 5,
    exitTransferFeeBps: 100,
    poolFeeBps: 1,
    spacexPathExitRatio: 0.8296,
    noConvergenceExitRatio: 0.6594,
  };

  it('nets the stated 5% when the plan holds', () => {
    const plan = outcomes(input).outcomes.find((o) => o.key === 'par')!;
    expect(plan.netExitRatioOfPar).toBeCloseTo(0.95, 12);
    expect(plan.exitRatioOfPar).toBeCloseTo(1, 12);
    expect(plan.netPts).toBeCloseTo((0.95 / 0.6729 - 1) * 100, 9);
    expect(plan.grossPts - plan.exitFeePts).toBeCloseTo(plan.netPts, 9);
    expect(plan.netUsd).toBeCloseTo(10 * plan.netPts, 9);
    expect(plan.fundingPts).toBe(0);
  });

  it('loses the round trip when the gap does not close', () => {
    const flat = outcomes(input).outcomes.find((o) => o.key === 'noConvergence')!;
    expect(flat.netPts).toBeCloseTo((0.6594 / 0.6729 - 1) * 100, 9);
    expect(flat.netPts).toBeLessThan(0);
    expect(flat.exitCostPct).toBeCloseTo(poolExitCostPct(100, 1), 12);
  });

  it('adds funding only when hedged', () => {
    const plan = outcomes({ ...input, hedged: true }).outcomes[0]!;
    expect(plan.fundingPts).toBeCloseTo((-9.1 * 164) / 365, 9);
    expect(plan.netPts).toBeCloseTo((0.95 / 0.6729 - 1) * 100 - (9.1 * 164) / 365, 9);
    expect(plan.netAnnualPct).toBeCloseTo((plan.netPts * 365) / 164, 9);
  });

  it('prices the plan outcome on each venue', () => {
    const f = (venue: string, annualisedPct: number): FundingHistory => ({ venue, coin: 'X', from: '', to: '', hours: 480, periods: 480, intervalHours: 1, meanHourlyPct: 0, annualisedPct, source: src });
    const set = outcomes(input, [f('Hyperliquid', -9.1), f('Binance', -11.9)]);
    expect(set.hedgeCosts.map((h) => h.venue)).toEqual(['Hyperliquid', 'Binance']);
    const base = (0.95 / 0.6729 - 1) * 100;
    expect(set.hedgeCosts[0]!.netPts).toBeCloseTo(base - (9.1 * 164) / 365, 9);
    expect(set.hedgeCosts[1]!.fundingPts).toBeCloseTo((-11.9 * 164) / 365, 9);
  });

  it('refuses a zero entry price', () => {
    expect(() => outcomes({ ...input, entryRatioOfPar: 0 })).toThrow();
  });
});

describe('holder choices', () => {
  const input = {
    shareEq: 48.18795303,
    publicUsdPerShare: 117.74,
    sellNowRatioOfPar: 0.6594,
    conversionCostPct: 5,
    transferFeeBps: 100,
    restAtFractionOfPar: 0.8,
    poolBuyRatioOfPar: 0.6729,
    daysToPlanEnd: 164,
    planEndDate: '2027-05-27',
  };

  it('orders the three ways out by what the holder keeps', () => {
    const { choices } = holderChoices(input);
    const by = Object.fromEntries(choices.map((c) => [c.key, c]));
    expect(by.sellNow!.netRatioOfPar).toBe(0.6594);
    expect(by.restOrder!.netRatioOfPar).toBeCloseTo(0.792, 12);
    expect(by.convertAtPlanEnd!.netRatioOfPar).toBeCloseTo(0.95, 12);
    expect(by.sellNow!.vsSellNowUsd).toBe(0);
    expect(by.convertAtPlanEnd!.vsSellNowUsd).toBeCloseTo(48.18795303 * (0.95 - 0.6594) * 117.74, 6);
    expect(by.convertAtPlanEnd!.waitDays).toBe(164);
    expect(by.restOrder!.waitDays).toBeNull();
    expect(by.sellNow!.costOfParPct).toBeCloseTo(34.06, 9);
  });

  it('says when a buyer would take the order today', () => {
    const far = holderChoices(input);
    expect(far.restOrderTakerCostRatio).toBeCloseTo(0.8 / 0.99, 12);
    expect(far.restOrderFillableNow).toBe(false);
    const near = holderChoices({ ...input, restAtFractionOfPar: 0.66 });
    expect(near.restOrderFillableNow).toBe(true);
    expect(near.choices[1]!.netRatioOfPar).toBeCloseTo(0.6534, 12);
  });
});

describe('funding', () => {
  it('annualises hourly payments', () => {
    const rows = Array.from({ length: 48 }, (_, i) => ({ t: i * 3_600_000, rate: 0.00001 }));
    const f = summariseFunding('Hyperliquid', 'xyz:ANT', rows, src);
    expect(f).toMatchObject({ periods: 48, intervalHours: 1, hours: 48 });
    expect(f.annualisedPct).toBeCloseTo(0.001 * 24 * 365, 9);
  });

  it('measures an eight-hour clock from the timestamps', () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ t: i * 8 * 3_600_000 + 1, rate: -0.0001 }));
    const f = summariseFunding('Binance', 'ANTUSDT', rows, src);
    expect(f).toMatchObject({ periods: 6, intervalHours: 8, hours: 48 });
    expect(f.annualisedPct).toBeCloseTo(-0.01 * 3 * 365, 9);
  });

  it('refuses an empty record', () => {
    expect(() => summariseFunding('x', 'y', [], src)).toThrow();
  });
});

describe('cost of trading', () => {
  it('splits a round trip into fees and what is left', () => {
    const rt = roundTrip('usd1000', 8.479, 0.67289547, 0.65937232, 100, 1);
    expect(rt.costPct).toBeCloseTo(2.01, 2);
    expect(rt.transferFeePct).toBeCloseTo(1.99, 9);
    expect(rt.poolFeePct).toBeCloseTo(0.02, 4);
    expect(rt.impactPct).toBeCloseTo(0, 2);
    expect(roundTrip('usd100', 1, 0.67, 0.66, 100, null).impactPct).toBeNull();
  });

  it('measures a quote against the pool price', () => {
    const p = { direction: 'sell', ratioOfPar: 0.8209311696, costVsSpotPct: null, impactPct: null } as LadderPoint;
    const sold = withCost(p, 0.8389409494, 100, 1);
    expect(sold.costVsSpotPct).toBeCloseTo(2.147, 3);
    expect(sold.impactPct).toBeCloseTo(2.147 - 1.0099, 3);
    const bought = withCost({ ...p, direction: 'buy', ratioOfPar: 0.8474998504 }, 0.8389409494, 100, 1);
    expect(bought.impactPct).toBeCloseTo(0, 6);
    expect(withCost(p, null, 100, 1).costVsSpotPct).toBeNull();
  });
});

describe('issuer plan', () => {
  const steps = [
    { date: '2026-12-14', markDiscountPct: 14.6 },
    { date: '2026-12-18', markDiscountPct: 12.1 },
    { date: '2027-01-08', markDiscountPct: 8.9 },
    { date: '2027-01-29', markDiscountPct: 5.9 },
    { date: '2027-02-19', markDiscountPct: 0 },
  ];
  const schedule: IssuerSchedule = {
    company: 'spacex',
    steps,
    markDiscountNowPct: 14.6,
    poolRatio: 0.8389,
    impliedDiscountPct: 11.95,
    sharePriceUsd: 144,
    tokenPriceUsd: 120,
    conversionCostPct: 5,
    zeroDate: '2027-02-19',
    source: src,
  };

  it('finds the spacing and the start of the step in force', () => {
    expect(stepGrid(steps, '2026-06-12')).toEqual({ spacingDays: 21, inForceSince: '2026-11-27' });
    expect(stepGrid(steps, '2026-06-13')).toEqual({ spacingDays: null, inForceSince: null });
    expect(stepGrid(steps.slice(0, 2), '2026-06-12')).toEqual({ spacingDays: null, inForceSince: null });
  });

  it('splits the executable gap into mark, cost and the rest', () => {
    const p = planVsMarket('spacex', 16.9631, 16.9532, schedule, '2026-12-14', [src])!;
    expect(p.planGapPct).toBeCloseTo(19.6, 9);
    expect(p.marketMinusPlanPts).toBeCloseTo(-2.6369, 4);
    expect(p.markDiscountPct + p.conversionCostPct + p.marketMinusPlanPts).toBeCloseTo(p.executableGapPct, 9);
    expect(p.impliedDiscountPct).toBeCloseTo(11.9631, 4);
    expect(p.poolMinusPlanPts).toBeCloseTo(-2.6468, 4);
    expect(p.nextStep).toEqual({ date: '2026-12-18', markDiscountPct: 12.1 });
    expect(planVsMarket('spacex', 16.9, null, schedule, '2026-12-19', [src])!.markDiscountPct).toBe(12.1);
    expect(planVsMarket('spacex', 16.9, null, schedule, '2026-12-01', [src])).toBeNull();
  });

  it('marks only the days a published step is known to cover', () => {
    const readings = [{ company: 'spacex' as const, readAt: '2026-12-14T05:00:00.000Z', lastSeenAt: '2026-12-15T05:00:00.000Z', steps }];
    const intervals = markIntervals(readings, '2026-06-12');
    expect(intervals).toEqual([{ from: '2026-11-27', to: '2026-12-15', markDiscountPct: 14.6 }]);
    const track = planTrack(
      [{ date: '2026-11-26', underParPct: 16.7 }, { date: '2026-11-27', underParPct: 16.5 }, { date: '2026-12-15', underParPct: 20.6 }, { date: '2026-12-16', underParPct: 17 }],
      intervals,
      5,
    );
    expect(track.map((p) => p.markDiscountPct)).toEqual([null, 14.6, 14.6, null]);
    expect(track[1]!.marketMinusPlanPts).toBeCloseTo(-3.1, 9);
    expect(trackSummary(track)).toMatchObject({ days: 2, narrowerThanPlan: 1, widerThanPlan: 1, from: '2026-11-27', to: '2026-12-15' });
    expect(trackSummary(track.slice(0, 1))).toBeNull();
  });
});

describe('wrapper spread', () => {
  it('compares the dearest with the cheapest on days with enough prices', () => {
    const s = wrapperSpread(
      {
        a: [[t('2026-07-01'), 100], [t('2026-07-02'), 100]],
        b: [[t('2026-07-01'), 132], [t('2026-07-02'), 120]],
        c: [[t('2026-07-01'), 110], [t('2026-07-02') + DAY / 2, 90]],
      },
      3,
    );
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ date: '2026-07-01', minUsd: 100, maxUsd: 132, count: 3 });
    expect(s[0]!.spreadPct).toBeCloseTo(32, 9);
  });
});
