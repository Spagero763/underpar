export type Attribution =
  | 'coingecko'
  | 'geckoterminal'
  | 'jupiter'
  | 'solana-rpc'
  | 'hyperliquid'
  | 'binance'
  | 'issuer'
  | 'press'
  | 'underpar';

export interface Source {
  label: string;
  url: string;
  /** ISO 8601 UTC */
  fetchedAt: string;
  attribution?: Attribution;
  /** present for POST calls, so the call can be repeated by hand */
  method?: 'GET' | 'POST';
  body?: string;
}

/** Wrapper returned by every live server function. */
export interface Live<T> {
  data: T;
  /** 'snapshot' means the network call failed or was skipped and committed data is shown */
  origin: 'live' | 'snapshot';
  /** ISO time the figures describe */
  asOf: string;
  sources: Source[];
  warnings: string[];
}

export type CompanyKey = 'anthropic' | 'spacex';
export type PublicSeriesKey = 'xstock' | 'backpack';

export interface TokenRef {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  program: 'token-2022' | 'token';
  coingeckoId: string | null;
}

export interface UnlockEntry {
  /** YYYY-MM-DD */
  date: string;
  /** share of the backing that unlocks on this date, percent; null when the issuer gives none */
  backingPct: number | null;
  status: 'reported' | 'expected';
  note: string;
  source: Source;
}

export interface ConversionTerms {
  /** public shares per share-equivalent at full unlock, before fees */
  parRatio: 1;
  feeStated: boolean;
  /** the issuer's stated cost of converting, percent, transfer fee and pool fee included; null if unstated */
  conversionCostPct: number | null;
  /** what a holder nets per share-equivalent once the mark discount is 0: 1 - conversionCostPct / 100 */
  netRatioAtFullUnlock: number | null;
  wording: string;
  /** YYYY-MM-DD; after it the issuer no longer promises liquidity at 1:1 */
  conversionDeadline: string | null;
  deadlineIsEstimate: boolean;
  notes: string[];
  sources: Source[];
}

/** The issuer's own published discount plan for a listed company, as read from its site. */
export interface IssuerSchedule {
  company: CompanyKey;
  /** mark discount the issuer plans to offer conversion at from each date, percent, before its conversion cost */
  steps: { date: string; markDiscountPct: number }[];
  markDiscountNowPct: number | null;
  /** pool price as the issuer reports it: public shares per share-equivalent before transfer and pool fee */
  poolRatio: number | null;
  /** the issuer's "current discount": net discount minus its conversion cost, percent */
  impliedDiscountPct: number | null;
  sharePriceUsd: number | null;
  tokenPriceUsd: number | null;
  conversionCostPct: number;
  /** date the plan reaches a 0% mark discount */
  zeroDate: string | null;
  source: Source;
}

export interface Pair {
  company: CompanyKey;
  companyName: string;
  ticker: string;
  locked: TokenRef;
  /** the token the conversion pool pays out */
  publicShare: TokenRef;
  /** second public-share token with a longer CoinGecko history */
  xstock: TokenRef;
  rwaId: string;
  rwaPreIpoId: string;
  /** first day the public share traded, YYYY-MM-DD */
  listingDate: string;
  conversionPool: { address: string; dex: string };
  issuerPage: string;
  unlocks: UnlockEntry[];
  /** end of the last company lock-up on the backing shares, as the issuer states or estimates it */
  lastLockupEndDate: string;
  /** date the issuer's plan reaches a 0% mark discount; days-to-unlock counts to this */
  finalUnlockDate: string;
  conversion: ConversionTerms;
}

export interface TransferFeeTier {
  epoch: number;
  bps: number;
  maximumFeeRaw: string;
}

export interface MintTerms {
  mint: string;
  program: 'token-2022' | 'token';
  decimals: number;
  supplyRaw: string;
  supplyShareEq: number;
  /** multiplier in force at `readAt` */
  multiplierNow: number;
  multiplier: number;
  newMultiplier: number;
  /** unix seconds; 0 when no change is scheduled */
  newMultiplierEffectiveAt: number;
  /** transfer fee in force at `epoch`, basis points; 0 when the mint has no fee extension */
  transferFeeBpsNow: number;
  olderFee: TransferFeeTier | null;
  newerFee: TransferFeeTier | null;
  epoch: number;
  pausable: boolean;
  paused: boolean;
  permanentDelegate: string | null;
  freezeAuthority: string | null;
  mintAuthority: string | null;
  transferFeeAuthority: string | null;
  pauseAuthority: string | null;
  multiplierAuthority: string | null;
  transferHookProgram: string | null;
  confidentialTransfer: boolean;
  /** ISO */
  readAt: string;
  slot: number;
  sources: Source[];
}

export type LadderSize = 'oneShareEq' | 'usd100' | 'usd1000' | 'usd10000';
export type LadderDirection = 'sell' | 'buy';

/** One Jupiter quote. sell = locked token in, public share out. buy = public share in, locked token out. */
export interface LadderPoint {
  size: LadderSize;
  direction: LadderDirection;
  inMint: string;
  outMint: string;
  inRaw: string;
  outRaw: string;
  /** locked-token side of the quote in share-equivalents (input when selling, output when buying) */
  lockedShareEq: number;
  /** public-share side of the quote in shares */
  publicShares: number;
  /** public shares per locked share-equivalent, as quoted, all fees netted. 1 is par. */
  ratioOfPar: number;
  /** (1 - ratioOfPar) x 100. Positive means under par. */
  underParPct: number;
  /** Jupiter's own price impact, percent. It is not consistent between directions; prefer impactPct. */
  priceImpactPct: number;
  /** all-in cost against the pool's own price before fees, percent; null until the pool price is known */
  costVsSpotPct: number | null;
  /** costVsSpotPct less the transfer fee and the conversion pool's fee: what size itself costs. Negative when another route beat the pool. */
  impactPct: number | null;
  /** dollars moved, from Jupiter swapUsdValue */
  usdValue: number | null;
  routeLabels: string[];
  /** true when the whole amount goes through the conversion pool */
  singlePool: boolean;
  slot: number | null;
  source: Source;
}

export interface PoolStats {
  address: string;
  dex: string;
  name: string;
  reserveUsd: number;
  volume24hUsd: number;
  trades24h: number;
  traders24h: number | null;
  /** pool swap fee, basis points, read from the pool's fee account; null if not read */
  feeBps: number | null;
  /** pool price before any fee, public shares per share-equivalent, from the pool account; null if not read */
  spotRatioOfPar: number | null;
  createdAt: string | null;
  source: Source;
}

export interface PerSharePrices {
  /** CoinGecko coin price of the locked token, already per share */
  lockedUsdPerShare: number | null;
  /** Backpack public share token (the conversion pool pays this out) */
  backpackUsdPerShare: number | null;
  xstockUsdPerShare: number | null;
  /** (1 - locked / public) x 100 against the series named in `against` */
  underParPct: number | null;
  against: PublicSeriesKey;
  lastUpdated: string | null;
  source: Source;
}

export interface CompanyTotals {
  rwaId: string;
  /** all tokenized versions of the company, all issuers, USD */
  tokenizedCapUsd: number | null;
  tokenizedVolume24hUsd: number | null;
  perpOpenInterestUsd: number | null;
  perpVolume24hUsd: number | null;
  source: Source;
}

export interface IssuerPowers {
  canPause: boolean;
  canFreeze: boolean;
  canSeize: boolean;
  canChangeFee: boolean;
  canMint: boolean;
  canChangeMultiplier: boolean;
  /** one key holds every power when this is set */
  singleAuthority: string | null;
}

export interface LedgerRow {
  company: CompanyKey;
  pair: Pair;
  locked: MintTerms;
  publicShare: MintTerms;
  issuerPowers: IssuerPowers;
  /** executable gap: Jupiter's best route for a sale of one share-equivalent, every fee netted */
  gapNow: { ratioOfPar: number; underParPct: number; source: Source };
  /** the same sale sent straight into the conversion pool, from the pool's own price and fees; null when the pool was not read */
  poolGap: { ratioOfPar: number; underParPct: number } | null;
  /** days to the date the issuer's plan reaches a 0% mark discount */
  daysToFinalUnlock: number;
  ladder: LadderPoint[];
  pool: PoolStats;
  prices: PerSharePrices;
  /** supplyShareEq x CoinGecko per-share price; our own figure */
  lockedCapUsd: number | null;
  holderAccounts: number | null;
  company_totals: CompanyTotals;
  roundTrip: RoundTripCost[];
  /** the issuer's own discount plan; null when it could not be read and the snapshot has none */
  issuer: IssuerSchedule | null;
  /** the issuer's plan against the executable price; null when the plan could not be read */
  planVsMarket: PlanVsMarket | null;
  sources: Source[];
}

/** The issuer's published plan against what the market pays, at one moment. */
export interface PlanVsMarket {
  company: CompanyKey;
  /** what a seller of one share-equivalent loses against par now, percent (Jupiter's best route, every fee netted) */
  executableGapPct: number;
  /** the same for a sale straight into the conversion pool, where the issuer provides its liquidity; null when the pool was not read */
  poolGapPct: number | null;
  /** poolGapPct - planGapPct, points */
  poolMinusPlanPts: number | null;
  /** the issuer's mark discount in force, percent, before its conversion cost */
  markDiscountPct: number;
  conversionCostPct: number;
  /** markDiscountPct + conversionCostPct: the gap a seller sees when the pool sits exactly on the plan */
  planGapPct: number;
  /** executableGapPct - planGapPct, points. Positive: the market pays less than the plan. Negative: it pays more. */
  marketMinusPlanPts: number;
  /** executableGapPct - conversionCostPct: the figure the issuer's page shows as the current discount */
  impliedDiscountPct: number;
  nextStep: { date: string; markDiscountPct: number } | null;
  zeroDate: string | null;
  sources: Source[];
}

/** A sentence from the issuer's site, kept word for word so the site can cite it. */
export interface IssuerQuote {
  key: string;
  question: string;
  text: string;
  /** true when the snapshot build found these exact words in the issuer's page script */
  verified: boolean;
  source: Source;
}

/** One day of the conversion pool against the plan. The mark is known only for the step in force when the plan was read. */
export interface PlanTrackPoint {
  date: string;
  /** last trade of the day in the conversion pool, percent under par; carries up to a point of fee noise */
  poolUnderParPct: number;
  /** poolUnderParPct - conversionCostPct */
  impliedDiscountPct: number;
  markDiscountPct: number | null;
  /** poolUnderParPct - (markDiscountPct + conversionCostPct); positive: the pool traded below the plan price */
  marketMinusPlanPts: number | null;
}

/** Everything the issuer publishes about how and when a locked token reaches par. */
export interface IssuerPlan {
  company: CompanyKey;
  page: string;
  /** the step in force on the read date, then the steps ahead. The issuer publishes no past steps. */
  steps: { date: string; markDiscountPct: number }[];
  /** days between published steps; the issuer says "roughly every 3 weeks from the IPO" */
  stepSpacingDays: number | null;
  /** start of the step in force, worked out from that spacing and the listing date; an inference, null if the spacing is irregular */
  inForceSince: string | null;
  unlockGroups: UnlockEntry[];
  lastLockupEndDate: string;
  lastLockupIsEstimate: boolean;
  /** date the plan reaches a 0% mark discount */
  zeroDate: string | null;
  conversionDeadline: string | null;
  deadlineIsEstimate: boolean;
  conversionCostPct: number;
  /** public shares a holder nets per share-equivalent at a 0% mark discount */
  netRatioAtPlanEnd: number;
  quotes: IssuerQuote[];
  /** daily closes of the conversion pool against the plan */
  track: PlanTrackPoint[];
  /** days in `track` with a known mark, and how many of them closed at a narrower gap than the plan */
  trackSummary: { days: number; narrowerThanPlan: number; widerThanPlan: number; from: string | null; to: string | null; minPts: number | null; maxPts: number | null } | null;
  sources: Source[];
}

export interface Ledger {
  rows: LedgerRow[];
  epoch: number;
}

/** Cost of buying the locked token and selling it straight back, for one size. */
export interface RoundTripCost {
  size: LadderSize;
  /** public shares in at the start */
  startShares: number;
  /** public shares back at the end */
  endShares: number;
  /** total loss, percent of the start */
  costPct: number;
  /** two transfer fees, percent */
  transferFeePct: number;
  /** two pool fees, percent; null if the pool fee was not read */
  poolFeePct: number | null;
  /** what is left after the two fee lines: price impact and rounding */
  impactPct: number | null;
}

export interface DailyPoint {
  /** YYYY-MM-DD, the UTC day the point is stamped with (a 00:00 UTC reading) */
  date: string;
  /** unix ms */
  t: number;
  /** locked token, USD per share-equivalent, split applied by us where the source did not */
  lockedUsd: number;
  /** public share token, USD per share; null before it existed */
  publicUsd: number | null;
  /** (1 - locked / public) x 100; null before the public token existed */
  underParPct: number | null;
  /** true when we divided the source value by the mint multiplier */
  restated: boolean;
}

export interface Candle {
  /** unix seconds, start of the candle */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  volumeUsd: number;
}

export interface IntradayPoint {
  /** unix seconds */
  t: number;
  lockedUsd: number | null;
  publicUsd: number | null;
  underParPct: number | null;
}

export interface IntradaySeries {
  /** candle width in minutes */
  intervalMin: number;
  from: string;
  to: string;
  /** which pool each leg comes from */
  lockedPool: { address: string; name: string; dex: string } | null;
  publicPool: { address: string; name: string; dex: string } | null;
  /** USD per share-equivalent, split applied */
  lockedCandles: Candle[];
  /** USD per share */
  publicCandles: Candle[];
  points: IntradayPoint[];
  note: string;
  sources: Source[];
}

export interface MonthlyMedian {
  /** YYYY-MM */
  month: string;
  label: string;
  days: number;
  medianUnderParPct: number;
  minUnderParPct: number;
  maxUnderParPct: number;
}

export interface ListingDayRow {
  date: string;
  label: string;
  lockedUsd: number;
  publicUsd: number | null;
  underParPct: number | null;
  /** change of the locked token from the previous daily point, percent */
  lockedChangePct: number | null;
}

export interface HedgedResult {
  from: string;
  to: string;
  days: number;
  lockedStartUsd: number;
  lockedEndUsd: number;
  publicStartUsd: number;
  publicEndUsd: number;
  lockedReturnPct: number;
  publicReturnPct: number;
  /** lockedReturnPct - publicReturnPct, percentage points, before funding and fees */
  hedgedPts: number;
  underParStartPct: number;
  underParEndPct: number;
  publicSeries: PublicSeriesKey;
}

export interface ListingReplay {
  company: CompanyKey;
  listingDate: string;
  /** date the split multiplier took effect, read from the mint */
  splitDate: string;
  splitMultiplier: number;
  /** true when the source series was already per share before the split date */
  sourceRestated: boolean;
  publicSeries: PublicSeriesKey;
  daily: DailyPoint[];
  /** the second public series on the same dates, for comparison */
  altPublic: { series: PublicSeriesKey; points: { date: string; usd: number }[] } | null;
  monthly: MonthlyMedian[];
  listingDays: ListingDayRow[];
  /** long the token, short the share, started on each day of the first weeks after listing, all ending on the last daily point */
  hedgedByStart: HedgedResult[];
  hedgedRange: { minPts: number; medianPts: number; maxPts: number; starts: number } | null;
  /** daily closes of the conversion pool itself, in public shares per share-equivalent as traders got them */
  poolDaily: { date: string; ratioOfPar: number; underParPct: number }[];
  intraday: IntradaySeries | null;
  /** headline figures, each recomputed by a test */
  headline: Record<string, number | string>;
  sources: Source[];
  fetchedAt: string;
}

export interface HedgeVenue {
  company: CompanyKey;
  market: string;
  exchangeId: string;
  symbol: string;
  isSolana: boolean;
  priceUsd: number | null;
  indexUsd: number | null;
  /** percent, as CoinGecko reports it */
  basisPct: number | null;
  spreadPct: number | null;
  /** percent per funding interval, as CoinGecko reports it; positive means longs pay shorts */
  fundingRatePct: number | null;
  openInterestUsd: number | null;
  volume24hUsd: number | null;
  lastTradedAt: string | null;
}

export interface FundingHistory {
  venue: string;
  coin: string;
  from: string;
  to: string;
  /** span covered, hours */
  hours: number;
  /** funding payments in the span */
  periods: number;
  /** hours between payments, measured from the timestamps */
  intervalHours: number;
  /** mean rate per hour, percent; positive means longs pay shorts */
  meanHourlyPct: number;
  /** what a short receives (negative: pays) per year at that mean, percent */
  annualisedPct: number;
  source: Source;
}

export interface HedgeTable {
  company: CompanyKey;
  venues: HedgeVenue[];
  venueCount: number;
  totalOpenInterestUsd: number;
  solanaOpenInterestUsd: number;
  /** Hyperliquid, the venue with the longest public record */
  fundingHistory: FundingHistory | null;
  /** every venue whose funding record could be read, largest open interest first */
  fundingByVenue: FundingHistory[];
  sources: Source[];
}

export type OutcomeKey = 'par' | 'spacexPath' | 'noConvergence';

export interface OutcomeInput {
  sizeUsd: number;
  /** public shares paid per share-equivalent received on the way in (buy quote, every fee netted) */
  entryRatioOfPar: number;
  days: number;
  hedged: boolean;
  /** what a short receives per year, percent; negative means the short pays */
  shortFundingAnnualPct: number;
  /** the issuer's stated conversion cost, percent, taken off a conversion at par */
  conversionCostPct: number;
  /** transfer fee and pool fee on a sale into the pool, basis points */
  exitTransferFeeBps: number;
  poolFeeBps: number;
  /** net shares per share-equivalent a seller gets if the gap ends where SpaceX stands now */
  spacexPathExitRatio: number;
  /** net shares per share-equivalent a seller gets today */
  noConvergenceExitRatio: number;
}

export interface Outcome {
  key: OutcomeKey;
  label: string;
  /** price at the end before exit costs, public shares per share-equivalent */
  exitRatioOfPar: number;
  /** exit costs, percent of what is sold or converted */
  exitCostPct: number;
  /** what the holder ends with per share-equivalent, all costs in */
  netExitRatioOfPar: number;
  /** gain measured in public shares before exit costs, percentage points */
  grossPts: number;
  exitFeePts: number;
  fundingPts: number;
  netPts: number;
  netUsd: number;
  /** netPts scaled to a year, simple */
  netAnnualPct: number;
  assumptions: string[];
}

export interface HedgeCost {
  venue: string;
  coin: string;
  /** what a short received per year over the measured span, percent; negative: paid */
  shortFundingAnnualPct: number;
  /** that rate over the holding period, points */
  fundingPts: number;
  /** the plan outcome with this hedge, points */
  netPts: number;
  netAnnualPct: number;
  measuredHours: number;
  source: Source;
}

export interface OutcomeSet {
  input: OutcomeInput;
  outcomes: Outcome[];
  /** the plan outcome hedged on each venue with a measured funding record; empty when none was given */
  hedgeCosts: HedgeCost[];
}

export interface HolderChoiceInput {
  shareEq: number;
  /** dollars per public share, for the dollar figures */
  publicUsdPerShare: number;
  /** net shares per share-equivalent a sale of this size gets now (Jupiter sell quote) */
  sellNowRatioOfPar: number;
  conversionCostPct: number;
  transferFeeBps: number;
  /** price of the resting order: public shares asked per share-equivalent */
  restAtFractionOfPar: number;
  /** what a buyer pays in the pool now per share-equivalent received (Jupiter buy quote) */
  poolBuyRatioOfPar: number;
  /** days to the plan's 0% date */
  daysToPlanEnd: number;
  planEndDate: string | null;
}

export interface HolderChoice {
  key: 'sellNow' | 'restOrder' | 'convertAtPlanEnd';
  label: string;
  /** public shares kept per share-equivalent held, every fee in */
  netRatioOfPar: number;
  netShares: number;
  netUsd: number;
  /** against selling now, dollars */
  vsSellNowUsd: number;
  /** percent of par given up */
  costOfParPct: number;
  /** days until the money arrives; null when it depends on a buyer turning up */
  waitDays: number | null;
  conditions: string[];
}

export interface HolderChoices {
  input: HolderChoiceInput;
  choices: HolderChoice[];
  /** a buyer takes the resting order only while the pool charges more than this per share-equivalent received */
  restOrderTakerCostRatio: number;
  /** true when the pool already charges more than the order does, so a buyer would take it today */
  restOrderFillableNow: boolean;
}

export interface WalletHolding {
  company: CompanyKey;
  mint: string;
  tokenAccounts: string[];
  raw: string;
  shareEq: number;
  /** ratio of par a sale of this size gets now (Jupiter, fees netted); null if no quote */
  exitRatioOfPar: number | null;
  valueAtExitUsd: number | null;
  valueAtParUsd: number | null;
  differenceUsd: number | null;
  publicUsdPerShare: number | null;
  frozen: boolean;
}

export interface WalletCheck {
  address: string;
  valid: boolean;
  holdings: WalletHolding[];
  totalAtExitUsd: number | null;
  totalAtParUsd: number | null;
  note: string | null;
}

export interface RefusalCheck {
  mint: string;
  company: CompanyKey;
  refused: boolean;
  httpStatus: number;
  /** Jupiter's own words */
  message: string | null;
  code: number | null;
  /** the same request for SOL to USDC, to show the endpoint itself works */
  control: { accepted: boolean; httpStatus: number; hasTransaction: boolean };
  makerUsed: string;
  source: Source;
}

export interface WrapperToken {
  coingeckoId: string;
  name: string;
  issuer: string;
  priceUsd: number | null;
  volume24hUsd: number | null;
  marketCapUsd: number | null;
  solanaMint: string | null;
  /** has at least one Solana pool with reserves, as read on the snapshot date */
  tradableOnSolana: boolean | null;
}

export interface WrapperSpreadPoint {
  date: string;
  minUsd: number;
  maxUsd: number;
  /** (max / min - 1) x 100 */
  spreadPct: number;
  count: number;
}

export interface OpenAiWrappers {
  wrappers: WrapperToken[];
  spreadNowPct: number | null;
  medianSpreadPct: number;
  daysCounted: number;
  /** minimum number of wrappers with a price for a day to count */
  minCount: number;
  series: WrapperSpreadPoint[];
  unitCaveat: string;
  sources: Source[];
}

export interface HolderStats {
  company: CompanyKey;
  mint: string;
  tokenAccounts: number;
  /** token accounts holding more than zero */
  accountsWithBalance: number;
  owners: number;
  /** distinct owners holding more than zero; the figure explorers call "holders" */
  ownersWithBalance: number;
  /** owners holding at least this many dollars, at `perShareUsd` */
  ownersByUsd: { minUsd: number; owners: number }[];
  ownersByShareEq: { minShareEq: number; owners: number }[];
  top10Pct: number;
  perShareUsd: number;
  source: Source;
}

/** Evidence that a Jupiter quote already includes the mint's transfer fee. */
export interface FeeNettingCheck {
  company: CompanyKey;
  /** pool price before fees, from the pool account */
  spotRatioOfPar: number;
  poolFeeBps: number;
  transferFeeBps: number;
  sellQuoted: number;
  sellIfNetted: number;
  sellIfNotNetted: number;
  buyQuoted: number;
  buyIfNetted: number;
  buyIfNotNetted: number;
  nets: boolean;
  poolSlot: number;
  quoteSlot: number | null;
  sources: Source[];
}

export interface Headline {
  key: string;
  label: string;
  value: number | string;
  unit: 'pct' | 'usd' | 'pts' | 'count' | 'ratio' | 'date' | 'text';
  /** the figure the build brief carried, when ours differs */
  briefValue?: number | string;
  sources: Source[];
}

export interface SnapshotMeta {
  builtAt: string;
  epoch: number;
  files: string[];
  headlines: Headline[];
}
