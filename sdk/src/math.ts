import { BPS, U64_MAX } from "./constants.js";

/** A multiplier as `mantissa * 2^exponent`, the exact value of the double stored in the mint. */
export interface Multiplier {
  mantissa: bigint;
  exponent: number;
}

export const ONE: Multiplier = { mantissa: 1n, exponent: 0 };

/** What the par maths needs to know about one mint. */
export interface Side {
  decimals: number;
  multiplier: Multiplier;
}

export interface TransferFee {
  basisPoints: number;
  maximumFee: bigint;
}

/** A mint's terms as they stand now. `MintState` fits this shape. */
export interface Terms extends Side {
  transferFee: TransferFee | null;
}

const LIMIT = 1n << 256n;

/** Decodes IEEE 754 double bits. Anything but a positive normal number is refused, as Token-2022 refuses it. */
export function decodeMultiplier(bits: bigint): Multiplier | null {
  const biased = (bits >> 52n) & 0x7ffn;
  if (bits >> 63n !== 0n || biased === 0n || biased === 0x7ffn) return null;
  let mantissa = (bits & ((1n << 52n) - 1n)) | (1n << 52n);
  let exponent = Number(biased) - 1075;
  while ((mantissa & 1n) === 0n) {
    mantissa >>= 1n;
    exponent += 1;
  }
  return { mantissa, exponent };
}

export function multiplierFromNumber(value: number): Multiplier | null {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value, true);
  return decodeMultiplier(view.getBigUint64(0, true));
}

export function multiplierToNumber(multiplier: Multiplier): number {
  return Number(multiplier.mantissa) * 2 ** multiplier.exponent;
}

function mul(a: bigint, b: bigint): bigint | null {
  const product = a * b;
  return product < LIMIT ? product : null;
}

function shl(value: bigint, bits: number): bigint | null {
  if (value === 0n) return value;
  return value.toString(2).length + bits <= 256 ? value << BigInt(bits) : null;
}

function pow10(exponent: number): bigint | null {
  return exponent <= 77 ? 10n ** BigInt(exponent) : null;
}

/**
 * Raw amount of the get mint owed for `giveAmount` raw units of the give mint at `parBps`, rounded up.
 * The same arithmetic as the program, 256 bit limits included: `null` where the program refuses.
 */
export function due(giveAmount: bigint, parBps: number, give: Side, get: Side): bigint | null {
  const priced = mul(giveAmount, BigInt(parBps));
  let numerator = priced === null ? null : mul(priced, give.multiplier.mantissa);
  let denominator = mul(get.multiplier.mantissa, BPS);
  if (numerator === null || denominator === null) return null;

  const decimals = get.decimals - give.decimals;
  const tens = pow10(Math.abs(decimals));
  if (tens === null) return null;
  if (decimals >= 0) numerator = mul(numerator, tens);
  else denominator = mul(denominator, tens);
  if (numerator === null || denominator === null) return null;

  const twos = give.multiplier.exponent - get.multiplier.exponent;
  if (twos >= 0) numerator = shl(numerator, twos);
  else denominator = shl(denominator, -twos);
  if (numerator === null || denominator === null) return null;

  const quotient = numerator / denominator;
  const rounded = numerator % denominator === 0n ? quotient : quotient + 1n;
  return rounded <= U64_MAX ? rounded : null;
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

/** The fee Token-2022 withholds from a transfer of `amount`. */
export function transferFee(amount: bigint, fee: TransferFee | null): bigint {
  if (!fee || fee.basisPoints === 0 || amount === 0n) return 0n;
  const raw = ceilDiv(amount * BigInt(fee.basisPoints), BPS);
  return raw < fee.maximumFee ? raw : fee.maximumFee;
}

/** The smallest amount to send so that `net` arrives, or `null` if no u64 amount does it. */
export function grossFor(net: bigint, fee: TransferFee | null): bigint | null {
  if (!fee || fee.basisPoints === 0) return net;
  if (net === 0n) return 0n;
  const fits = (value: bigint) => (value <= U64_MAX ? value : null);
  if (BigInt(fee.basisPoints) === BPS) return fits(net + fee.maximumFee);
  const raw = ceilDiv(net * BPS, BPS - BigInt(fee.basisPoints));
  return raw - net >= fee.maximumFee ? fits(net + fee.maximumFee) : fits(raw);
}

export interface FillQuote {
  /** What leaves the vault. */
  giveAmount: bigint;
  /** What the maker's balance must rise by. */
  due: bigint;
  /** What the taker sends: `due` plus the get mint's transfer fee. Use it as `maxPay`. */
  pay: bigint;
  /** What reaches the taker after the give mint's transfer fee. */
  takerReceives: bigint;
}

/** What a fill of `giveAmount` costs and delivers at the mints' present terms. */
export function quoteFill(parBps: number, giveAmount: bigint, give: Terms, get: Terms): FillQuote | null {
  const owed = due(giveAmount, parBps, give, get);
  if (owed === null) return null;
  const pay = grossFor(owed, get.transferFee);
  if (pay === null) return null;
  return { giveAmount, due: owed, pay, takerReceives: giveAmount - transferFee(giveAmount, give.transferFee) };
}

/** The largest fill of at most `available` that costs the taker no more than `maxPay`. */
export function largestFillFor(maxPay: bigint, available: bigint, parBps: number, give: Terms, get: Terms): FillQuote | null {
  let low = 0n;
  let high = available;
  while (low < high) {
    const middle = (low + high + 1n) / 2n;
    const quote = quoteFill(parBps, middle, give, get);
    if (quote !== null && quote.pay <= maxPay) low = middle;
    else high = middle - 1n;
  }
  return low === 0n ? null : quoteFill(parBps, low, give, get);
}

/** Raw amount as scaled UI units (share-equivalents for these tokens). For display only. */
export function uiAmount(raw: bigint, side: Side): number {
  // multiplied as integers first, so 0.297 token at multiplier 10 shows as 2.97 and not 2.9699999999999998
  return (Number(raw * side.multiplier.mantissa) * 2 ** side.multiplier.exponent) / 10 ** side.decimals;
}

/** The raw amount for a decimal string of scaled UI units, rounded down. `null` if the text is not a number. */
export function rawAmount(ui: string, side: Side): bigint | null {
  const match = /^(\d*)(?:\.(\d*))?$/.exec(ui.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const fraction = match[2] ?? "";
  let numerator = BigInt((match[1] ?? "") + fraction) * 10n ** BigInt(side.decimals);
  let denominator = 10n ** BigInt(fraction.length) * side.multiplier.mantissa;
  if (side.multiplier.exponent >= 0) denominator <<= BigInt(side.multiplier.exponent);
  else numerator <<= BigInt(-side.multiplier.exponent);
  return numerator / denominator;
}

/** `parBps` as get units per give unit. */
export function parFraction(parBps: number): number {
  return parBps / Number(BPS);
}
