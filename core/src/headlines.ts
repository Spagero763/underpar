import type { ChecksFile, HedgeFile, HoldersFile, IssuerPlanFile } from './files';
import { formatDay, round } from './math';
import type { CompanyKey, Headline, Ledger, ListingReplay, OpenAiWrappers, Source } from './types';

export interface HeadlineInput {
  replays: Record<CompanyKey, ListingReplay>;
  ledger: Ledger;
  hedge: HedgeFile;
  wrappers: OpenAiWrappers;
  holders: HoldersFile;
  checks: ChecksFile;
  plans: IssuerPlanFile;
}

/**
 * Every figure the site or the video may quote, computed from the snapshot.
 * briefValue is what the build brief carried, kept only so a difference is visible.
 */
export function headlines(input: HeadlineInput): Headline[] {
  const { replays, ledger, hedge, wrappers, holders, checks, plans } = input;
  const out: Headline[] = [];
  const add = (
    key: string,
    label: string,
    value: number | string,
    unit: Headline['unit'],
    sources: Source[],
    briefValue?: number | string,
  ) => {
    const h: Headline = { key, label, value, unit, sources };
    if (briefValue !== undefined && briefValue !== value) h.briefValue = briefValue;
    out.push(h);
  };

  const a = replays.anthropic;
  const s = replays.spacex;
  const dayA = (d: string) => a.daily.find((p) => p.date === d)!;
  const dayS = (d: string) => s.daily.find((p) => p.date === d)!;
  const cgA = a.sources.slice(0, 2);
  const cgS = s.sources.slice(0, 2);

  add('anthropic.locked.2026-11-18', 'Anthropic PreStocks per share, 18 Nov 2026 00:00 UTC', round(dayA('2026-11-18').lockedUsd, 2), 'usd', cgA.slice(0, 1), 96.38);
  add('anthropic.locked.2026-11-19', 'Anthropic PreStocks per share, 19 Nov 2026 00:00 UTC', round(dayA('2026-11-19').lockedUsd, 2), 'usd', cgA.slice(0, 1), 85.5);
  add('anthropic.locked.2026-11-20', 'Anthropic PreStocks per share, 20 Nov 2026 00:00 UTC', round(dayA('2026-11-20').lockedUsd, 2), 'usd', cgA.slice(0, 1), 54.19);
  add('anthropic.listingDayChangePct', 'Anthropic PreStocks, 00:00 UTC 19 Nov to 00:00 UTC 20 Nov 2026', round((dayA('2026-11-20').lockedUsd / dayA('2026-11-19').lockedUsd - 1) * 100, 1), 'pct', cgA.slice(0, 1), -36.6);
  add('anthropic.underPar.2026-11-19', 'Anthropic PreStocks under the public share token before the session, 19 Nov 2026', round(dayA('2026-11-19').underParPct!, 1), 'pct', cgA);
  add('anthropic.underPar.2026-11-20', 'Anthropic PreStocks under the public share token, 20 Nov 2026', round(dayA('2026-11-20').underParPct!, 1), 'pct', cgA, 42.4);
  for (const m of a.monthly) add(`anthropic.median.${m.month}`, `Anthropic median gap, ${m.label} (${m.days} days)`, round(m.medianUnderParPct, 1), 'pct', cgA);

  add('spacex.locked.2026-06-10.source', 'SpaceX PreStocks as CoinGecko reports it on 10 Jun 2026, before the split', round(dayS('2026-06-10').lockedUsd * s.splitMultiplier, 2), 'usd', cgS.slice(0, 1), 678.9);
  add('spacex.locked.2026-06-10', 'SpaceX PreStocks per share-equivalent on 10 Jun 2026, split applied by us', round(dayS('2026-06-10').lockedUsd, 2), 'usd', cgS.slice(0, 1));
  add('spacex.locked.2026-06-11', 'SpaceX PreStocks per share on 11 Jun 2026', round(dayS('2026-06-11').lockedUsd, 2), 'usd', cgS.slice(0, 1), 142.49);
  add('spacex.underPar.2026-06-12', 'SpaceX PreStocks under the public share token before the session, 12 Jun 2026', round(dayS('2026-06-12').underParPct!, 1), 'pct', cgS, 19.2);
  add('spacex.underPar.2026-06-13', 'SpaceX PreStocks under the public share token, 13 Jun 2026', round(dayS('2026-06-13').underParPct!, 1), 'pct', cgS, 35.3);
  const briefMedians: Record<string, number> = { '2026-06': 33.1, '2026-07': 28.5, '2026-08': 24.8, '2026-09': 21.3, '2026-10': 19.6, '2026-11': 20.1, '2026-12': 16.7 };
  for (const m of s.monthly) add(`spacex.median.${m.month}`, `SpaceX median gap, ${m.label} (${m.days} days)`, round(m.medianUnderParPct, 1), 'pct', cgS, briefMedians[m.month]);
  add('spacex.underPar.2026-12-08', 'SpaceX gap on 8 Dec 2026', round(dayS('2026-12-08').underParPct!, 1), 'pct', cgS, 17.6);
  add('spacex.underPar.2026-12-12', 'SpaceX gap on 12 Dec 2026, the day the issuer says 67% of the backing unlocked', round(dayS('2026-12-12').underParPct!, 1), 'pct', cgS);
  add('spacex.underPar.2026-12-14', 'SpaceX gap on 14 Dec 2026 00:00 UTC', round(dayS('2026-12-14').underParPct!, 1), 'pct', cgS, 17.0);

  // the result swings with the start day, so only the spread across start days is published
  for (const [r, cg, window] of [[s, cgS, '13 to 30 Jun 2026'], [a, cgA, '20 to 30 Nov 2026']] as const) {
    if (!r.hedgedRange) continue;
    const to = formatDay(r.hedgedByStart[0]!.to);
    const what = `${r.company === 'spacex' ? 'SpaceX' : 'Anthropic'}: long the token, short the share, held to ${to}, before funding and fees`;
    add(`${r.company}.hedged.median`, `${what}; median over ${r.hedgedRange.starts} start days (${window})`, round(r.hedgedRange.medianPts, 1), 'pts', cg);
    add(`${r.company}.hedged.min`, `${what}; worst start day`, round(r.hedgedRange.minPts, 1), 'pts', cg);
    add(`${r.company}.hedged.max`, `${what}; best start day`, round(r.hedgedRange.maxPts, 1), 'pts', cg);
    add(`${r.company}.hedged.positiveStarts`, `${what}; start days that ended ahead, of ${r.hedgedRange.starts}`, r.hedgedByStart.filter((h) => h.hedgedPts > 0).length, 'count', cg);
  }
  if (s.altPublic) {
    const alt = new Map(s.altPublic.points.map((p) => [p.date, p.usd]));
    const diffs = s.daily.filter((p) => p.publicUsd !== null && alt.has(p.date)).map((p) => Math.abs(alt.get(p.date)! / p.publicUsd! - 1) * 100);
    add('spacex.publicSeries.maxDivergencePct', `Largest daily difference between SPCX (Backpack) and SpaceX xStock over ${diffs.length} days`, round(Math.max(...diffs), 2), 'pct', s.sources.slice(1, 3));
  }

  for (const row of ledger.rows) {
    const c = row.company;
    const name = row.pair.companyName;
    const one = row.ladder.find((p) => p.size === 'oneShareEq' && p.direction === 'sell')!;
    const buy = row.ladder.find((p) => p.size === 'usd1000' && p.direction === 'buy') ?? row.ladder.find((p) => p.direction === 'buy')!;
    const brief = c === 'anthropic' ? { shares: 0.659372, under: 34.1, fee: 100 } : { shares: 0.830369, under: 17.0, fee: 100 };
    add(`${c}.quote.oneShareEq`, `One ${name} share-equivalent sells for this many public shares (Jupiter, fees netted)`, round(one.ratioOfPar, 6), 'ratio', [one.source], brief.shares);
    add(`${c}.quote.underParPct`, `${name}: executable gap to par on Jupiter's best route`, round(one.underParPct, 1), 'pct', [one.source], brief.under);
    if (row.poolGap) {
      const poolRead = checks.feeNetting[c].sources.slice(0, 1);
      add(`${c}.pool.oneShareEq`, `One ${name} share-equivalent sold straight into the conversion pool, in public shares`, round(row.poolGap.ratioOfPar, 6), 'ratio', poolRead, brief.shares);
      add(`${c}.pool.underParPct`, `${name}: gap to par in the conversion pool`, round(row.poolGap.underParPct, 1), 'pct', poolRead, brief.under);
    }
    add(`${c}.transferFeeBps`, `${name} PreStocks transfer fee in force at epoch ${row.locked.epoch}`, row.locked.transferFeeBpsNow, 'count', row.locked.sources, brief.fee);
    add(`${c}.multiplier`, `${name} PreStocks multiplier in force`, row.locked.multiplierNow, 'ratio', row.locked.sources, c === 'anthropic' ? 10 : 5);

    const plan = plans.plans[c];
    const pvm = row.planVsMarket;
    add(`${c}.plan.zeroDate`, `${name}: date the issuer's plan reaches a 0% mark discount`, plan.zeroDate ?? 'none published', 'date', [plan.sources[0]!], c === 'anthropic' ? '2027-05-27' : 'Dec 2026 (67%) and 2 Feb 2027 (33%)');
    add(`${c}.plan.conversionCostPct`, `${name}: the issuer's stated cost of converting`, plan.conversionCostPct, 'pct', plan.quotes.filter((q) => q.key === 'cost').map((q) => q.source), 'unstated');
    add(`${c}.plan.netRatioAtPlanEnd`, `${name}: public shares a holder nets per share-equivalent when the plan ends`, plan.netRatioAtPlanEnd, 'ratio', plan.sources.slice(0, 1), 1);
    if (plan.conversionDeadline) add(`${c}.plan.conversionDeadline`, `${name}: last day the issuer promises liquidity at 1:1${plan.deadlineIsEstimate ? ' (its estimate)' : ''}`, plan.conversionDeadline, 'date', plan.sources.slice(1));
    if (pvm) {
      add(`${c}.plan.markDiscountPct`, `${name}: the issuer's mark discount in force`, pvm.markDiscountPct, 'pct', [plan.sources[0]!]);
      add(`${c}.plan.planGapPct`, `${name}: mark discount plus the conversion cost`, round(pvm.planGapPct, 1), 'pct', [plan.sources[0]!]);
      add(`${c}.plan.marketMinusPlanPts`, `${name}: best-route gap minus the plan (positive: the market pays less than the plan)`, round(pvm.marketMinusPlanPts, 1), 'pts', pvm.sources);
      if (pvm.poolMinusPlanPts !== null) add(`${c}.plan.poolMinusPlanPts`, `${name}: conversion pool gap minus the plan`, round(pvm.poolMinusPlanPts, 1), 'pts', pvm.sources);
      if (pvm.nextStep) add(`${c}.plan.nextStep`, `${name}: next step of the plan, to a ${pvm.nextStep.markDiscountPct}% mark discount`, pvm.nextStep.date, 'date', [plan.sources[0]!]);
    }
    const ts = plan.trackSummary;
    if (ts) {
      add(`${c}.plan.track.days`, `${name}: daily closes of the conversion pool under the step in force (${formatDay(ts.from!)} to ${formatDay(ts.to!)})`, ts.days, 'count', plan.sources.slice(0, 1));
      add(`${c}.plan.track.narrowerThanPlan`, `${name}: of those, closes at a narrower gap than the plan`, ts.narrowerThanPlan, 'count', plan.sources.slice(0, 1));
      add(`${c}.plan.track.widerThanPlan`, `${name}: of those, closes at a wider gap than the plan`, ts.widerThanPlan, 'count', plan.sources.slice(0, 1));
    }
    add(`${c}.buyer.entryRatio`, `${name}: public shares paid per share-equivalent bought, $1,000 (Jupiter, fees netted)`, round(buy.ratioOfPar, 4), 'ratio', [buy.source]);
    add(`${c}.buyer.planReturnPct`, `${name}: gain against the public share if bought today and converted when the plan ends`, round((plan.netRatioAtPlanEnd / buy.ratioOfPar - 1) * 100, 1), 'pct', [buy.source, plan.sources[0]!]);
    add(`${c}.daysToPlanEnd`, `${name}: days from the snapshot to the plan's end`, row.daysToFinalUnlock, 'count', [plan.sources[0]!]);

    if (row.lockedCapUsd !== null) add(`${c}.lockedCapUsd`, `${name} PreStocks: share-equivalents outstanding times the per-share price`, Math.round(row.lockedCapUsd), 'usd', [...row.locked.sources, row.prices.source]);
    const h = holders.stats[c];
    add(`${c}.ownersWithBalance`, `${name} PreStocks owners holding more than zero`, h.ownersWithBalance, 'count', [h.source], c === 'anthropic' ? 112000 : undefined);
    add(`${c}.ownersUsd100`, `${name} PreStocks owners holding $100 or more`, h.ownersByUsd.find((x) => x.minUsd === 100)!.owners, 'count', [h.source]);
    add(`${c}.ownersUsd1000`, `${name} PreStocks owners holding $1,000 or more`, h.ownersByUsd.find((x) => x.minUsd === 1000)!.owners, 'count', [h.source]);
    add(`${c}.top10Pct`, `${name} PreStocks: share of supply held by the ten largest owners`, h.top10Pct, 'pct', [h.source]);
    for (const rt of row.roundTrip) {
      if (rt.size === 'oneShareEq') continue;
      add(`${c}.roundTrip.${rt.size}`, `${name}: cost of buying $${rt.size.slice(3).replace(/(\d)(?=(\d{3})+$)/g, '$1,')} and selling it straight back`, round(rt.costPct, 2), 'pct', [one.source]);
    }
    for (const p of row.ladder) {
      if (p.size === 'oneShareEq' || p.impactPct === null) continue;
      add(`${c}.impact.${p.direction}.${p.size}`, `${name}: price impact of a $${p.size.slice(3).replace(/(\d)(?=(\d{3})+$)/g, '$1,')} ${p.direction}, after the transfer fee and pool fee`, round(p.impactPct, 2), 'pct', [p.source]);
    }
    const t = hedge.tables[c];
    add(`${c}.perp.venues`, `${name}: perpetual markets listed by CoinGecko`, t.venueCount, 'count', t.sources.slice(0, 1), c === 'anthropic' ? 62 : 67);
    add(`${c}.perp.openInterestUsd`, `${name}: open interest across those markets`, Math.round(t.totalOpenInterestUsd), 'usd', t.sources.slice(0, 1));
    add(`${c}.perp.solanaOpenInterestUsd`, `${name}: open interest on Solana venues`, Math.round(t.solanaOpenInterestUsd), 'usd', t.sources.slice(0, 1));
    for (const f of t.fundingByVenue) {
      add(`${c}.funding.${f.venue.toLowerCase()}.shortAnnualPct`, `${name}: what a short received per year on ${f.venue} over the last ${f.hours} hours (negative: paid)`, round(f.annualisedPct, 1), 'pct', [f.source], f.venue === 'Hyperliquid' ? (c === 'anthropic' ? -5.9 : 5.2) : undefined);
    }
    const r = checks.refusal[c];
    add(`${c}.triggerOrderRefused`, `Jupiter trigger order for ${name} PreStocks`, r.refused ? `refused: ${r.message}` : 'accepted', 'text', [r.source]);
    const n = checks.feeNetting[c];
    add(`${c}.quoteNetsTransferFee`, `${name}: Jupiter quote includes the transfer fee`, n.nets ? 'yes' : 'no', 'text', n.sources);
  }

  add('openai.medianSpreadPct', `OpenAI wrappers: median gap between dearest and cheapest over ${wrappers.daysCounted} days`, round(wrappers.medianSpreadPct, 1), 'pct', wrappers.sources.slice(1), 32.0);
  add('openai.daysCounted', 'OpenAI wrappers: days with at least three priced', wrappers.daysCounted, 'count', wrappers.sources.slice(1), 171);
  return out;
}
