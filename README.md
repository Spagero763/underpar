# Underpar

[![test](https://github.com/Spagero763/underpar/actions/workflows/test.yml/badge.svg)](https://github.com/Spagero763/underpar/actions/workflows/test.yml)

Know what a locked share is worth.

When a private company lists, the token that tracked its private shares does not jump to the price of the public share. The shares behind it are locked, the issuer swaps them on a published plan, and until that plan ends the token trades under the share. On 14 Dec 2026 one share-equivalent of the Anthropic token sold for 0.67 of a public Anthropic share on Solana.

Underpar is a ledger of that gap and an order desk for it:

- **The ledger** shows, for each token, what a sale really returns now, what the issuer's plan says the gap should be today, how far the market sits from the plan, and what the last listing did over the same stretch.
- **Par orders** are an owner-less Solana program that lets a holder name a price as a share of par and wait for it, because the limit-order venues refuse these mints.

Live: https://useunderpar.vercel.app

![The ledger](docs/ledger.png)

## What the ledger says

Figures from the snapshot of 14 Dec 2026, which ships in `data/` and is what the page shows first.

| | Anthropic | SpaceX |
| --- | --- | --- |
| Public shares one share-equivalent sells for (best route, fees netted) | 0.670 | 0.830 |
| Gap to par, best route | 33.0% | 17.0% |
| Gap to par, the issuer's conversion pool | 34.1% | 17.0% |
| Issuer's mark discount in force | 27.1% | 14.6% |
| Issuer's stated cost of converting | 5% | 5% |
| Plan gap (mark plus cost) | 32.1% | 19.6% |
| Market against the plan | 0.9 points wider | 2.6 points narrower |
| Plan reaches a 0% mark | 27 May 2027 | 19 Feb 2027 |
| Transfer fee on the mint | 1% | 1% |

Two more things the page does not let you skip:

- **Buying the gap and shorting the share is not free money.** Held to 14 Dec, the pair ended ahead on 18 of 18 start days for SpaceX (median 20.4 points before funding and fees) and on 1 of 11 for Anthropic (median minus 7.5). Shorting the Anthropic share cost 9.2% a year on the cheapest venue over the 20 days before the snapshot.
- **Few people hold enough for this to matter.** 112,227 wallets hold the Anthropic token; 1,145 of them hold $100 or more. For SpaceX it is 695 of 9,296.

Every figure on the page carries its source and the time it was read. Figures computed here are labelled Underpar.

## Why a program

A holder who does not like the pool's price has nowhere to leave an order. Jupiter's trigger orders answer a request for the Anthropic mint with:

```
unable to validate create order request: Mint Pren1FvFX6J3E4kXhJuCiAD5aDmGEb7qJRncwA8Lkhw has transfer fee
```

The site sends that request live and shows the reply. The same request for SOL to USDC goes through.

The par order program takes these mints as they are:

- An order is a price in basis points of par, not a token amount. Par is worked out at fill time from both mints' decimals and the current share multiplier, so a split or a change of multiplier between placing and filling cannot move the price.
- The maker is paid first and the program checks what actually arrived, after the transfer fee, before anything leaves the vault.
- Partial fills, an optional expiry, cancel at any time. The vault harvests its withheld fees and closes when the order is done, and the rent goes back to the maker.
- No owner, no admin, no fee, no config account.

Three instructions: `place`, `fill`, `cancel`. The details are in [programs/underpar/README.md](programs/underpar/README.md).

### On devnet

| | |
| --- | --- |
| Program | [`BjsP6MNoKKJRx21pdukSMpExKLm1923vGLwnDeeMvYhj`](https://explorer.solana.com/address/BjsP6MNoKKJRx21pdukSMpExKLm1923vGLwnDeeMvYhj?cluster=devnet), upgrade authority removed |
| Mock locked share | [`8CAY6yuUpuPUfXbXJeMUL5oxSGxgGjCDoQqPJKGs5xEU`](https://explorer.solana.com/address/8CAY6yuUpuPUfXbXJeMUL5oxSGxgGjCDoQqPJKGs5xEU?cluster=devnet) |
| Mock public share | [`6NUzK4RHqE3mMLaNGAWh5PvEbBwkDwP3d1v1UVD3HCnV`](https://explorer.solana.com/address/6NUzK4RHqE3mMLaNGAWh5PvEbBwkDwP3d1v1UVD3HCnV?cluster=devnet) |
| Proof | [Place](https://explorer.solana.com/tx/qguU5dcaYmEoA3pCqXE4V73WuG2wRD53rPFv1XARRKxyAKMfZY9W67f6RH1mEs1uLQZDwhJPerWdbYhkFj56NkJ?cluster=devnet), [Fill](https://explorer.solana.com/tx/5Kpqf1xFqeRpAzSqjaWzuaoVoCHtR1XZNj5hAv7JT3jn77edMopBPmB6tVpeg6o5oEXyase1V635oSBL1RBHoLTF?cluster=devnet), [Cancel](https://explorer.solana.com/tx/3HaHvxd3HTNnoe8S2k6KUvApFkot6ZZRYvQ11z9PCecc5oFXahUS2nGU94rNLEezNu9fop8gxvguJqYcvd8wxM7C?cluster=devnet): one order on the mock pair, placed, part filled and cancelled |

The mock pair carries the extension set of the real mints: 1% transfer fee, a share multiplier of 10, pause, permanent delegate, freeze. The real mints do not exist on devnet, so the desk there trades the mock pair and says so. The addresses are in `sdk/deployments/devnet.json`; `scripts/devnet-mint.sh <address>` mints the pair to any wallet.

![The order desk](docs/desk.png)

## Run it

You need Node 20 or later and pnpm 10.

```bash
git clone https://github.com/spagero763/underpar
cd underpar
pnpm install
pnpm --filter app dev
```

Open http://localhost:5210. No key, no wallet and no env file are needed: the page reads public endpoints, and where one does not answer it shows the snapshot in `data/` and says so.

To see it with the network off:

```bash
UNDERPAR_OFFLINE=1 pnpm --filter app dev
```

### Env

All optional. Copy `app/.env.example` to `app/.env.local`.

| Name | What it does |
| --- | --- |
| `COINGECKO_API_KEY` | A CoinGecko key. Without one the public endpoints are used at their lower rate limit. |
| `COINGECKO_API_PLAN` | `demo` or `pro`, which picks the host and header for the key. |
| `SOLANA_RPC_URL` | Mainnet RPC for the mint, pool and wallet reads. Defaults to the public endpoint. |
| `SOLANA_DEVNET_RPC_URL` | Devnet RPC for the order desk's server routes. |
| `NEXT_PUBLIC_SITE_URL` | The site's address, for link previews. |
| `NEXT_PUBLIC_UNDERPAR_CLUSTER` | `localnet` or `mainnet-beta`. Unset means devnet. |
| `NEXT_PUBLIC_UNDERPAR_RPC_URL` | RPC the browser uses for the order desk. |
| `NEXT_PUBLIC_UNDERPAR_PROGRAM_ID` | Program address, needed only for mainnet. |
| `UNDERPAR_DEVNET_FAUCET_KEY` | Key of the devnet mock issuer, so the desk can hand a visitor test tokens. |
| `UNDERPAR_OFFLINE` | `1` reads only the snapshot. |

### Tests

```bash
pnpm test:program                  # 61 tests: the program against the mainnet mints and the real token program
pnpm test:sdk                      # 37 tests: the TypeScript client
pnpm --filter @underpar/core test  # 90 tests: the data engine
pnpm --filter app lint
pnpm --filter app typecheck
pnpm --filter app build
```

All of these run on every push. The program tests need Rust, the Solana CLI and Anchor 1.2.2. They run in LiteSVM on copies of the four mainnet mint accounts and the deployed Token-2022 binary, so the 1% fee, the share multiplier, the pause switch and the permanent delegate behave as they do on mainnet. `scripts/fetch-mainnet-fixtures.sh` refreshes the copies.

### Orders on a local chain

```bash
anchor build --ignore-keys
scripts/local-validator.sh                                    # terminal 1
NEXT_PUBLIC_UNDERPAR_CLUSTER=localnet pnpm --filter app dev   # terminal 2
scripts/local-fund.sh <address shown on the desk>             # terminal 3
```

The local chain loads the real mints, so an order placed there pays the real fee. `scripts/local-e2e.sh` places, fills and cancels through the client without the site.

## How the CoinGecko API is used

It is the price history, the market list and the venue map. None of the ledger exists without it.

| Endpoint | What it feeds |
| --- | --- |
| `/rwas/{id}` and `/rwas/list` | The company as CoinGecko sees it: every token that wraps its share, the tokenized price, and the size of its perpetual markets. This is how the token, the public share and the other wrappers are tied to one company. |
| `/coins/markets` | Current prices of all ten tokens in one call. The live gap and the spread between OpenAI wrappers come from it. |
| `/derivatives?rwa_ids=` | Every perpetual on the public share: venue, funding and open interest. This prices the short leg of the hedge. |
| `/onchain/networks/solana/tokens/{mint}/pools` and `/pools/multi` | The pools of each mint, and the reserves and prices of the conversion pools. |
| `/coins/{id}/market_chart` | Daily prices of each token and its public share since listing. The gap series, the monthly medians, the listing-day fall and the replay of the SpaceX listing all come from dividing one series by the other. |
| `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` | 15-minute candles around each listing and daily closes of the conversion pool, which is how the market is measured against each step of the issuer's plan. |
| `/coins/{id}/tickers?depth=true` | Where each token trades and how deep each venue is. |

The first four are called while the site runs. The last three build the snapshot in `data/` (`pnpm --filter @underpar/core snapshot`, 24 calls).

Calls are cached on the server (30 minutes for the ledger, an hour for the hedge tables), which keeps a busy month near 7,200 calls, inside the free Demo plan. Prices and markets are marked "Data by CoinGecko API" and pool data "On-chain data by GeckoTerminal" next to where they appear.

## How Solana is used

- **The terms are read from the mints.** Transfer fee, share multiplier and the date it takes effect, pause switch, permanent delegate, freeze and mint authority all come from the Token-2022 extensions of each mint over RPC. Nothing about a token's terms is typed in by hand.
- **The executable price is read from the chain.** The conversion pool's state gives the pool price; Jupiter quotes give the best route with the transfer fee netted.
- **The holder counts are a full census.** Every token account of each mint, grouped by owner.
- **The wallet check** reads any address's balances of these tokens and prices them at what they would sell for now and at par.
- **Par orders are a Solana program** (Anchor), described above, with a TypeScript client in `sdk/`.

## Limits

- The program is unaudited and is deployed on devnet only. The desk says so before you sign.
- The issuer can pause either mint, change the transfer fee, and move tokens with its permanent delegate. An order cannot protect you from that, and the page shows which of these switches each mint carries.
- The plan is the issuer's own schedule, not a promise. The ledger measures the market against it and reports the days it missed.
- The hedged record is short: 18 start days for SpaceX, 11 for Anthropic.
- Fewer than two thousand wallets hold $100 or more of either token.
- Nothing here is advice.

## Layout

```
programs/underpar   the par order program and its tests
sdk                 TypeScript client for the program
core                data engine: clients, the gap and plan arithmetic, the snapshot builder
data                the snapshot the page falls back to
app                 the site (Next.js)
scripts             local chain, devnet setup, mainnet fixtures
```

## Sources

Data by CoinGecko API. On-chain data by GeckoTerminal. Conversion plans from the issuer's own published schedule. Quotes from Jupiter. Funding rates from Hyperliquid and Binance.

MIT licence.
