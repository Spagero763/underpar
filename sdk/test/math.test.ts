import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  decodeMultiplier,
  due,
  grossFor,
  largestFillFor,
  multiplierFromNumber,
  multiplierToNumber,
  quoteFill,
  rawAmount,
  type Side,
  type Terms,
  transferFee,
  uiAmount,
} from "../src/index.js";

const { maths } = JSON.parse(readFileSync(new URL("./vectors.json", import.meta.url), "utf8"));

const side = (decimals: number, value: number): Side => ({ decimals, multiplier: multiplierFromNumber(value)! });
const terms = (decimals: number, value: number, basisPoints?: number): Terms => ({
  ...side(decimals, value),
  transferFee: basisPoints === undefined ? null : { basisPoints, maximumFee: (1n << 64n) - 1n },
});

describe("the program's vectors", () => {
  it("decodes every multiplier the same way", () => {
    expect(maths.multipliers.length).toBeGreaterThan(10);
    for (const vector of maths.multipliers) {
      const decoded = decodeMultiplier(BigInt(`0x${vector.bits}`));
      if (vector.mantissa === null) expect(decoded).toBeNull();
      else expect(decoded).toEqual({ mantissa: BigInt(vector.mantissa), exponent: vector.exponent });
    }
  });

  it("computes every amount owed the same way, refusals included", () => {
    expect(maths.dues.length).toBeGreaterThan(600);
    let refused = 0;
    for (const v of maths.dues) {
      const give = { decimals: v.giveDecimals, multiplier: decodeMultiplier(BigInt(`0x${v.giveMultiplier}`))! };
      const get = { decimals: v.getDecimals, multiplier: decodeMultiplier(BigInt(`0x${v.getMultiplier}`))! };
      const ours = due(BigInt(v.giveAmount), v.parBps, give, get);
      expect(ours === null ? null : ours.toString(), JSON.stringify(v)).toBe(v.due);
      if (v.due === null) refused += 1;
    }
    expect(refused).toBeGreaterThan(0);
    expect(refused).toBeLessThan(maths.dues.length);
  });

  it("computes every transfer fee and gross amount the same way", () => {
    expect(maths.fees.length).toBe(300);
    for (const v of maths.fees) {
      const fee = { basisPoints: v.basisPoints, maximumFee: BigInt(v.maximumFee) };
      expect(transferFee(BigInt(v.amount), fee).toString()).toBe(v.fee);
      const gross = grossFor(BigInt(v.amount), fee);
      expect(gross === null ? null : gross.toString(), JSON.stringify(v)).toBe(v.grossFor);
    }
  });
});

describe("quotes", () => {
  const locked = terms(9, 10, 100);
  const share = terms(6, 1);

  it("prices one locked share-equivalent at 0.97 of a share", () => {
    expect(quoteFill(9_700, 100_000_000n, locked, share)).toEqual({
      giveAmount: 100_000_000n,
      due: 970_000n,
      pay: 970_000n,
      takerReceives: 99_000_000n,
    });
  });

  it("adds the fee to what the taker sends when the payment is in the fee token", () => {
    expect(quoteFill(15_000, 1_000_000n, share, locked)).toEqual({
      giveAmount: 1_000_000n,
      due: 150_000_000n,
      pay: 151_515_152n,
      takerReceives: 1_000_000n,
    });
  });

  it("finds the largest fill a budget covers", () => {
    const quote = largestFillFor(970_000n, 990_000_000n, 9_700, locked, share)!;
    expect(quote.pay).toBeLessThanOrEqual(970_000n);
    expect(quote.giveAmount).toBe(100_000_000n);
    expect(quoteFill(9_700, quote.giveAmount + 1n, locked, share)!.pay).toBeGreaterThan(970_000n);
    expect(largestFillFor(10n ** 12n, 990_000_000n, 9_700, locked, share)!.giveAmount).toBe(990_000_000n);
    expect(largestFillFor(0n, 990_000_000n, 9_700, locked, share)).toBeNull();
  });
});

describe("display amounts", () => {
  it("converts raw units to share-equivalents and back", () => {
    expect(uiAmount(100_000_000n, side(9, 10))).toBe(1);
    expect(uiAmount(200_000_000n, side(9, 5))).toBe(1);
    expect(uiAmount(297_000_000n, side(9, 10))).toBe(2.97);
    expect(uiAmount(1_000_000_000n, side(9, 1.4861347))).toBe(1.4861347);
    expect(rawAmount("1", side(9, 10))).toBe(100_000_000n);
    expect(rawAmount("2.5", side(9, 5))).toBe(500_000_000n);
    expect(rawAmount("0.000001", side(6, 1))).toBe(1n);
    expect(rawAmount(".5", side(6, 1))).toBe(500_000n);
    // rounded down, never up
    expect(rawAmount("0.0000019", side(6, 1))).toBe(1n);
    expect(rawAmount("1", side(9, 3))).toBe(333_333_333n);
  });

  it("refuses text that is not a plain decimal", () => {
    for (const text of ["", ".", "1e9", "-1", "1,000", "abc"]) expect(rawAmount(text, side(6, 1))).toBeNull();
  });

  it("round-trips a multiplier through a number", () => {
    for (const value of [1, 5, 10, 1.4861347, 0.1]) expect(multiplierToNumber(multiplierFromNumber(value)!)).toBe(value);
  });
});
