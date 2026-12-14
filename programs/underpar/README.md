# underpar

Resting orders between two tokens that stand for the same share, priced as a fraction of par.

A maker escrows one token and names a price in basis points of par. Anyone can fill all or part of the
order by paying the other token straight to the maker. The program holds no fee, has no owner, admin or
configuration account, and is deployed with no upgrade authority.

## Par

The locked-share tokens carry Token-2022's scaled UI amount: one raw unit stands for
`multiplier / 10^decimals` shares, and the issuer moves the multiplier when the share count per token
changes. Par is the rate at which the same number of shares changes hands. For a fill of `give` raw units
the maker is owed, in raw units of the other mint,

```
due = ceil(give * give_multiplier / 10^give_decimals * par_bps / 10,000 * 10^get_decimals / get_multiplier)
```

`par_bps` of 10,000 is par and 9,700 is 3% under it. Both multipliers and both decimals are read from the
mint accounts when the fill runs, so an order placed before a split is filled at the ratio in force after
it. A new multiplier takes over at its effective timestamp, the same switch Token-2022 makes.

The multiplier is stored as an f64. The program decodes its bits to `mantissa * 2^exponent`, does the
whole calculation in 256-bit integers and rounds up once, in the maker's favour. Nothing is computed in
floating point. A multiplier that is zero, negative, subnormal, infinite or not a number is refused, and
a result that does not fit is refused with `MathOverflow` instead of wrapping. In practice the maths
covers multipliers from about 2^-20 to 2^20 with mints up to 12 decimals apart.

## Instructions

`place(id, give_amount, par_bps, expires_at)` creates the order and its vault and moves `give_amount`
from the maker into the vault. The order is for what reached the vault, which is less than `give_amount`
when the mint charges a transfer fee. `expires_at` is a unix time, or 0 for no expiry.

`fill(give_amount, max_pay)` pays the maker for `give_amount` raw units and sends them from the vault to
the taker. The taker never sends more than `max_pay`. When the vault reaches zero, the vault and the
order close and their rent returns to the maker.

`cancel()` returns what the vault holds to the maker and closes both accounts. Only the maker can call
it, and it works on an expired order.

Each instruction emits an event: `Placed`, `Filled`, `Cancelled`.

## Accounts

| account | address | size |
| --- | --- | --- |
| order | PDA of `["order", maker, id as u64 little endian]` | 134 bytes |
| vault | PDA of `["vault", order]`, a token account owned by the order | 165 to 187 bytes, by mint |

The maker is paid into the maker's associated token account for the get mint. It has to exist before a
fill; anyone can open it.

The vault's balance is the order. `give_remaining` in the order account is set from the vault after every
instruction, and a fill is bounded by what the vault holds at that moment. Tokens sent to a vault from
outside become part of the order, and tokens taken out of it by the issuer shrink it.

## Transfer fees

The fee in force is the mint's older or newer fee by the current epoch, as Token-2022 picks it.

A fee on the give mint is charged on every move: into the vault at placement, out to the taker on a fill,
and back to the maker on a cancel. Placing and cancelling 100 tokens at a 1% fee returns 98.01.

A fee on the get mint is paid by the taker. The program works out what must be sent for `due` to arrive
with Token-2022's own `calculate_pre_fee_amount`, checks it against `max_pay`, then measures how far the
maker's balance rose and refuses the fill with `MakerUnderpaid` if that is less than `due`.

Token-2022 keeps a token account open while it holds withheld fees, so before closing a vault the program
moves them to the mint, where the issuer's withdraw authority collects them as it would from any account.

## What the issuer can still do

The four mints this was built for have a pause authority, a freeze authority, a permanent delegate, a
transfer fee authority, a transfer hook authority and a multiplier authority. The program cannot protect
an order against any of them.

| issuer action | effect on a resting order |
| --- | --- |
| pause the give mint | place, fill and cancel fail until it is resumed |
| pause the get mint | fills fail; cancel still works |
| freeze the vault | fill and cancel fail until it is thawed |
| freeze the maker's receiving account | fills fail; cancel still works |
| make new token accounts start frozen | placing fails, and a taker whose account opens afterwards cannot be filled; accounts opened before are unaffected |
| pull tokens from the vault with the permanent delegate | the order shrinks to what is left; an emptied order can still be cancelled for its rent |
| change the transfer fee | the new fee applies from its epoch to fills and to cancel |
| change the multiplier | fills are priced at the new ratio from its effective time |
| set a transfer hook program on either mint | fills are refused; if it is the give mint, cancel fails inside Token-2022 until the hook is removed |

## Refusals

| error | when |
| --- | --- |
| `ZeroAmount` | an amount of zero, or a placement of which nothing reached the vault |
| `ZeroPrice` | `par_bps` of zero |
| `SameMint` | the same mint on both sides |
| `ExpiryInPast` | an expiry that is not in the future at placement |
| `OrderExpired` | a fill at or after `expires_at` |
| `TransferHookSet` | either mint has a transfer hook program |
| `InterestBearingMint` | either mint is interest bearing |
| `BadMultiplier` | a multiplier that is not a positive normal number |
| `ExceedsRemaining` | a fill larger than the vault's balance |
| `PayAboveMax` | the payment, fee included, is above `max_pay` |
| `MakerUnderpaid` | the maker's balance rose by less than `due` |
| `MathOverflow` | an amount outside what the integer maths can hold |

Wrong mints, wrong token accounts, a vault or maker that does not belong to the order and a missing
signature are refused by the account constraints before the handler runs.

## Build and test

```
anchor build --ignore-keys
cargo test
```

The tests run in LiteSVM against the four mint accounts and the Token-2022 program as read from mainnet
on 14 Dec 2026, kept under `tests/fixtures` with their checksums. `scripts/fetch-mainnet-fixtures.sh`
reads them again. Issuer actions in the tests are the real Token-2022 instructions, with signature checks
off so the issuers' own keys can be named as signers.
