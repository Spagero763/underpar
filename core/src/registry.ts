import type { CompanyKey, Pair, Source } from './types';

export const MINTS = {
  anthropicLocked: 'Pren1FvFX6J3E4kXhJuCiAD5aDmGEb7qJRncwA8Lkhw',
  spacexLocked: 'PreANxuXjsy2pvisWWMNB6YaJNzr7681wJJr2rHsfTh',
  ant: 'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe',
  spcx: 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb',
  antXstock: 'XsYzw7XHj8K2WHeoeNQVyevMmzjzXfcJ8tQ4FmdN1DL',
  spcxXstock: 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8',
  openaiLocked: 'PreweJYECqtQwBtpxHL171nL2K6umo692gTm7Q3rpgF',
} as const;

/** Split facts read from each mint's ScaledUiAmount extension on 14 Dec 2026. */
export const SPLITS: Record<CompanyKey, { effectiveAt: number; multiplier: number; sourceRestated: boolean }> = {
  // CoinGecko restated Anthropic's history per share; it left SpaceX's pre-split points in old tokens.
  anthropic: { effectiveAt: 1793851320, multiplier: 10, sourceRestated: true },
  spacex: { effectiveAt: 1781065800, multiplier: 5, sourceRestated: false },
};

const ISSUER_READ_AT = '2026-12-14T04:38:07.000Z';

const issuerPage = (company: CompanyKey, what: string): Source => ({
  label: `PreStocks ${company === 'anthropic' ? 'Anthropic' : 'SpaceX'} page, ${what}`,
  url: `https://prestocks.com/${company}`,
  fetchedAt: ISSUER_READ_AT,
  attribution: 'issuer',
});

const CONVERSION_WORDING =
  'Once the underlying shares are fully unlocked and received, conversion liquidity is provided at a 0% discount, which is 1:1 into the public stock token, before fees.';
const COST_WORDING =
  'Converting costs 5% on top of the discount, inclusive of the transfer fee and pool fee.';

export const PAIRS: Record<CompanyKey, Pair> = {
  anthropic: {
    company: 'anthropic',
    companyName: 'Anthropic',
    ticker: 'ANT',
    locked: {
      mint: MINTS.anthropicLocked,
      symbol: 'ANTHROPIC',
      name: 'Anthropic PreStocks',
      decimals: 9,
      program: 'token-2022',
      coingeckoId: 'anthropic-prestocks-2',
    },
    publicShare: {
      mint: MINTS.ant,
      symbol: 'ANT',
      name: 'Anthropic - Backpack Securities',
      decimals: 6,
      program: 'token-2022',
      coingeckoId: null,
    },
    xstock: {
      mint: MINTS.antXstock,
      symbol: 'ANTx',
      name: 'Anthropic xStock',
      decimals: 8,
      program: 'token-2022',
      coingeckoId: 'anthropic-xstock',
    },
    rwaId: 'anthropic',
    rwaPreIpoId: 'anthropic-pre-ipo',
    listingDate: '2026-11-19',
    conversionPool: { address: '2HmUEB8WXgoC797RPh97the6tnJcpp7kHxpQjZRFTdkv', dex: 'Raydium CLMM' },
    issuerPage: 'https://prestocks.com/anthropic',
    unlocks: [
      ['2027-01-15', 12],
      ['2027-02-12', 14],
      ['2027-03-01', 22],
      ['2027-03-29', 19],
      ['2027-04-26', 19],
      ['2027-05-27', 14],
    ].map(([date, pct]) => ({
      date: date as string,
      backingPct: pct as number,
      status: 'expected' as const,
      note: 'Date the issuer expects to receive this part of the backing shares. It is an estimate and depends on when Anthropic reports full-year 2026 results.',
      source: issuerPage('anthropic', 'FAQ "Why does the discount continue until 27 May 2027?"'),
    })),
    lastLockupEndDate: '2027-05-17',
    finalUnlockDate: '2027-05-27',
    conversion: {
      parRatio: 1,
      feeStated: true,
      conversionCostPct: 5,
      netRatioAtFullUnlock: 0.95,
      wording: `${CONVERSION_WORDING} ${COST_WORDING}`,
      conversionDeadline: '2027-08-17',
      deadlineIsEstimate: true,
      notes: [
        'The deadline is three months after the last unlock, which the issuer estimates at 17 May 2027; it says the deadline may be earlier.',
        'After the deadline the tokens do not expire, but liquidity at 1:1 is no longer promised.',
        'Converting means selling the token into the public share token in the conversion pool. No identity check.',
      ],
      sources: [issuerPage('anthropic', 'FAQ on conversion, deadline and fees')],
    },
  },
  spacex: {
    company: 'spacex',
    companyName: 'SpaceX',
    ticker: 'SPCX',
    locked: {
      mint: MINTS.spacexLocked,
      symbol: 'SPACEX',
      name: 'SpaceX PreStocks',
      decimals: 9,
      program: 'token-2022',
      coingeckoId: 'spacex-prestocks-2',
    },
    publicShare: {
      mint: MINTS.spcx,
      symbol: 'SPCX',
      name: 'SpaceX - Backpack Securities',
      decimals: 6,
      program: 'token-2022',
      coingeckoId: 'spacex-backpack-securities',
    },
    xstock: {
      mint: MINTS.spcxXstock,
      symbol: 'SPCXx',
      name: 'SpaceX xStock',
      decimals: 8,
      program: 'token-2022',
      coingeckoId: 'spacex-xstocks',
    },
    rwaId: 'spacex',
    rwaPreIpoId: 'spacex-pre-ipo',
    listingDate: '2026-06-12',
    conversionPool: { address: 'hPepu6zAuzJfFZshUWhsiPqG4LFe1FhHsd9gbQy45nE', dex: 'Raydium CLMM' },
    issuerPage: 'https://prestocks.com/spacex',
    unlocks: [
      {
        date: '2026-12-12',
        backingPct: 67,
        status: 'reported',
        note: 'About 67% of the backing is SpaceX shares, unlocking on 12 December 2026. Unlocked shares still have to be distributed and received before they add conversion liquidity.',
        source: issuerPage('spacex', 'FAQ "Why does the discount continue until February 2027?"'),
      },
      {
        date: '2027-02-02',
        backingPct: 33,
        status: 'expected',
        note: 'About 33% was xAI shares, which became SpaceX shares under a company lock-up until 2 February 2027.',
        source: issuerPage('spacex', 'FAQ "Why does the discount continue until February 2027?"'),
      },
    ],
    lastLockupEndDate: '2027-02-02',
    finalUnlockDate: '2027-02-19',
    conversion: {
      parRatio: 1,
      feeStated: true,
      conversionCostPct: 5,
      netRatioAtFullUnlock: 0.95,
      wording: `${CONVERSION_WORDING} ${COST_WORDING}`,
      conversionDeadline: '2027-05-02',
      deadlineIsEstimate: false,
      notes: [
        'The deadline is three months after the last unlock on 2 February 2027.',
        'After the deadline the tokens do not expire, but liquidity at 1:1 is no longer promised.',
        'Converting means selling the token into the public share token in the conversion pool. No identity check.',
      ],
      sources: [issuerPage('spacex', 'FAQ on conversion, deadline and fees')],
    },
  },
};

export const COMPANIES: CompanyKey[] = ['anthropic', 'spacex'];

export const ISSUER_AUTHORITY = 'WV9PJN7XTmTLVwbutCLFxp8TyePee6Xq5mRq6Fti5Wc';

export const OPENAI_WRAPPER_IDS = [
  'openai-prestocks-2',
  'openai-republic-pre-ipo',
  'openai-tessera-pre-ipo',
  'openai-ondo-private-market-note',
  'openai-gate-pre-ipo',
] as const;

/** Derivatives exchange ids on CoinGecko that settle on Solana. */
export const SOLANA_PERP_VENUES = ['phoenix', 'pacifica', 'bulk', 'gmx-perpetuals-v2-solana'];

export const EXPLORER = 'https://solscan.io';
export const shortAddress = (a: string): string => `${a.slice(0, 4)}...${a.slice(-4)}`;
