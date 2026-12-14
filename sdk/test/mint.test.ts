import { PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type ChainClock, type MintState, parseClock, parseMint, TOKEN_2022_PROGRAM_ID } from "../src/index.js";

const FIXTURES = new URL("../../programs/underpar/tests/fixtures/", import.meta.url);
const ANTHROPIC = "Pren1FvFX6J3E4kXhJuCiAD5aDmGEb7qJRncwA8Lkhw";
const SPACEX = "PreANxuXjsy2pvisWWMNB6YaJNzr7681wJJr2rHsfTh";
const ANT = "ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe";
const SPCX = "SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb";
const LOCKED_ISSUER = "WV9PJN7XTmTLVwbutCLFxp8TyePee6Xq5mRq6Fti5Wc";
const PUBLIC_ISSUER = "2cVYpagTt7ZGc3mmTXBa7fAznUtx5DUu6aCq8uVDaf4a";

// 14 Dec 2026 04:15 UTC, when the accounts were read
const NOW: ChainClock = { slot: 481_275_201n, epoch: 1114n, unixTimestamp: 1_797_221_700n };
const U64_MAX = (1n << 64n) - 1n;

function load(address: string, asOf: ChainClock = NOW, patch?: (data: Buffer) => void): MintState {
  const { account } = JSON.parse(readFileSync(new URL(`${address}.json`, FIXTURES), "utf8"));
  const data = Buffer.from(account.data[0], "base64");
  patch?.(data);
  return parseMint(new PublicKey(address), { owner: new PublicKey(account.owner), data }, asOf);
}

const text = (key: PublicKey | null) => key?.toBase58() ?? null;

describe("the real mints, as read on mainnet", () => {
  it("reads the Anthropic locked token", () => {
    const mint = load(ANTHROPIC);
    expect(mint.tokenProgram.equals(TOKEN_2022_PROGRAM_ID)).toBe(true);
    expect(mint.decimals).toBe(9);
    expect(mint.supply).toBe(5_015_365_334_013n);
    expect(mint.multiplier).toEqual({ mantissa: 5n, exponent: 1 });
    expect(mint.multiplierValue).toBe(10);
    expect(mint.scaledUiAmount).toMatchObject({ multiplier: 1, newMultiplier: 10, newMultiplierEffectiveTimestamp: 1_793_851_320n });
    expect(mint.transferFee).toEqual({ basisPoints: 100, maximumFee: U64_MAX });
    expect(mint.transferFeeConfig?.older).toEqual({ epoch: 1048n, basisPoints: 500, maximumFee: U64_MAX });
    expect(mint.transferFeeConfig?.newer).toEqual({ epoch: 1050n, basisPoints: 100, maximumFee: U64_MAX });
    expect(mint.paused).toBe(false);
    expect(mint.transferHook).toEqual({ authority: new PublicKey(LOCKED_ISSUER), programId: null });
    expect(mint.interestBearing).toBe(false);
    expect(mint.refusal).toBeNull();
    // one key can pause, freeze, mint, take tokens, change the fee, the multiplier and the hook
    const authorities = [
      mint.mintAuthority,
      mint.freezeAuthority,
      mint.pauseAuthority,
      mint.permanentDelegate,
      mint.scaledUiAmount!.authority,
      mint.transferFeeConfig!.configAuthority,
      mint.transferFeeConfig!.withdrawWithheldAuthority,
      mint.transferHook!.authority,
    ];
    expect(authorities.map(text)).toEqual(Array(8).fill(LOCKED_ISSUER));
  });

  it("reads the SpaceX locked token", () => {
    const mint = load(SPACEX);
    expect(mint.decimals).toBe(9);
    expect(mint.multiplierValue).toBe(5);
    expect(mint.scaledUiAmount?.newMultiplierEffectiveTimestamp).toBe(1_781_065_800n);
    expect(mint.transferFee).toEqual({ basisPoints: 100, maximumFee: U64_MAX });
    expect(mint.transferFeeConfig?.older).toMatchObject({ epoch: 1032n, basisPoints: 50 });
    expect(mint.transferFeeConfig?.newer).toMatchObject({ epoch: 1039n, basisPoints: 100 });
    expect(text(mint.permanentDelegate)).toBe(LOCKED_ISSUER);
  });

  it("reads the two public shares", () => {
    for (const address of [ANT, SPCX]) {
      const mint = load(address);
      expect(mint.decimals).toBe(6);
      expect(mint.multiplier).toEqual({ mantissa: 1n, exponent: 0 });
      expect(mint.transferFee).toBeNull();
      expect(mint.transferFeeConfig).toBeNull();
      expect(mint.paused).toBe(false);
      expect(text(mint.pauseAuthority)).toBe(PUBLIC_ISSUER);
      expect(text(mint.permanentDelegate)).toBe(PUBLIC_ISSUER);
      expect(text(mint.freezeAuthority)).toBe(PUBLIC_ISSUER);
      expect(mint.transferHook?.programId).toBeNull();
      expect(mint.refusal).toBeNull();
    }
  });
});

describe("terms that depend on the clock", () => {
  it("switches the multiplier at its effective timestamp", () => {
    const before = load(ANTHROPIC, { ...NOW, unixTimestamp: 1_793_851_319n });
    const at = load(ANTHROPIC, { ...NOW, unixTimestamp: 1_793_851_320n });
    expect(before.multiplierValue).toBe(1);
    expect(at.multiplierValue).toBe(10);
  });

  it("switches the transfer fee at the newer epoch", () => {
    expect(load(ANTHROPIC, { ...NOW, epoch: 1049n }).transferFee?.basisPoints).toBe(500);
    expect(load(ANTHROPIC, { ...NOW, epoch: 1050n }).transferFee?.basisPoints).toBe(100);
    expect(load(SPACEX, { ...NOW, epoch: 1038n }).transferFee?.basisPoints).toBe(50);
    expect(load(SPACEX, { ...NOW, epoch: 1039n }).transferFee?.basisPoints).toBe(100);
  });

  it("reads the clock sysvar", () => {
    const data = Buffer.alloc(40);
    data.writeBigUInt64LE(481_275_201n, 0);
    data.writeBigInt64LE(1_797_000_000n, 8);
    data.writeBigUInt64LE(1114n, 16);
    data.writeBigUInt64LE(1115n, 24);
    data.writeBigInt64LE(1_797_221_700n, 32);
    expect(parseClock(data)).toEqual(NOW);
  });
});

describe("what the issuer can change", () => {
  // each extension is found by its type and length header, then one field is rewritten in place
  function field(data: Buffer, type: number, offset: number): number {
    let at = 166;
    while (at + 4 <= data.length) {
      const length = data.readUInt16LE(at + 2);
      if (data.readUInt16LE(at) === type) return at + 4 + offset;
      at += 4 + length;
    }
    throw new Error(`extension ${type} not found`);
  }

  it("reports a paused mint", () => {
    const mint = load(ANTHROPIC, NOW, (data) => data.writeUInt8(1, field(data, 26, 32)));
    expect(mint.paused).toBe(true);
  });

  it("reports a transfer hook program as a refusal", () => {
    const hook = new PublicKey(new Uint8Array(32).fill(5));
    const mint = load(ANT, NOW, (data) => data.set(hook.toBytes(), field(data, 14, 32)));
    expect(text(mint.transferHook?.programId ?? null)).toBe(hook.toBase58());
    expect(mint.refusal).toBe("TransferHookSet");
  });

  it("reports a multiplier the program cannot use", () => {
    const mint = load(ANTHROPIC, NOW, (data) => data.writeDoubleLE(0, field(data, 25, 48)));
    expect(mint.refusal).toBe("BadMultiplier");
  });

  it("refuses an account that no token program owns", () => {
    const { account } = JSON.parse(readFileSync(new URL(`${ANT}.json`, FIXTURES), "utf8"));
    const data = Buffer.from(account.data[0], "base64");
    expect(() => parseMint(new PublicKey(ANT), { owner: PublicKey.default, data }, NOW)).toThrow("not owned by a token program");
  });
});
