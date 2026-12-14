import { type Connection, PublicKey } from "@solana/web3.js";
import { Reader } from "./bytes.js";
import { CLOCK_SYSVAR, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "./constants.js";
import { decodeMultiplier, multiplierToNumber, type Multiplier, ONE, type TransferFee } from "./math.js";

export interface ChainClock {
  slot: bigint;
  epoch: bigint;
  unixTimestamp: bigint;
}

export interface FeeTier extends TransferFee {
  /** First epoch this tier applies. */
  epoch: bigint;
}

/** Why the program will not take orders on a mint. */
export type MintRefusal = "TransferHookSet" | "InterestBearingMint" | "BadMultiplier";

export interface MintState {
  address: PublicKey;
  tokenProgram: PublicKey;
  decimals: number;
  supply: bigint;
  mintAuthority: PublicKey | null;
  freezeAuthority: PublicKey | null;

  /** The multiplier in force at `asOf`, exact. One when the mint has no scaled UI amount. */
  multiplier: Multiplier;
  multiplierValue: number;
  scaledUiAmount: {
    authority: PublicKey | null;
    multiplier: number;
    newMultiplier: number;
    newMultiplierEffectiveTimestamp: bigint;
  } | null;

  /** The transfer fee in force at `asOf`, or `null` when the mint charges none. */
  transferFee: TransferFee | null;
  transferFeeConfig: {
    configAuthority: PublicKey | null;
    withdrawWithheldAuthority: PublicKey | null;
    withheldAmount: bigint;
    older: FeeTier;
    newer: FeeTier;
  } | null;

  paused: boolean;
  pauseAuthority: PublicKey | null;
  permanentDelegate: PublicKey | null;
  transferHook: { authority: PublicKey | null; programId: PublicKey | null } | null;
  interestBearing: boolean;

  /** Set when place and fill would be refused for this mint. */
  refusal: MintRefusal | null;
  asOf: ChainClock;
}

const EXTENSION = {
  transferFeeConfig: 1,
  interestBearingConfig: 10,
  permanentDelegate: 12,
  transferHook: 14,
  scaledUiAmount: 25,
  pausable: 26,
} as const;

const BASE_MINT_SIZE = 82;
const EXTENSIONS_START = 166;
const MINT_ACCOUNT_TYPE = 1;

function extensions(data: Uint8Array): Map<number, Uint8Array> {
  const found = new Map<number, Uint8Array>();
  if (data.length <= EXTENSIONS_START || data[EXTENSIONS_START - 1] !== MINT_ACCOUNT_TYPE) return found;
  const reader = new Reader(data, EXTENSIONS_START);
  while (reader.remaining >= 4) {
    const type = reader.u16();
    const length = reader.u16();
    if (type === 0 || length > reader.remaining) break;
    found.set(type, data.subarray(reader.offset, reader.offset + length));
    reader.offset += length;
  }
  return found;
}

function f64(reader: Reader): { bits: bigint; value: number } {
  const bits = reader.u64();
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, bits, true);
  return { bits, value: view.getFloat64(0, true) };
}

function feeTier(reader: Reader): FeeTier {
  const epoch = reader.u64();
  const maximumFee = reader.u64();
  return { epoch, maximumFee, basisPoints: reader.u16() };
}

export function parseClock(data: Uint8Array): ChainClock {
  const reader = new Reader(data);
  const slot = reader.u64();
  reader.i64();
  const epoch = reader.u64();
  reader.u64();
  return { slot, epoch, unixTimestamp: reader.i64() };
}

/** Reads a mint account as the program reads it, at the given clock. */
export function parseMint(address: PublicKey, account: { owner: PublicKey; data: Uint8Array }, asOf: ChainClock): MintState {
  const { owner, data } = account;
  if (!owner.equals(TOKEN_PROGRAM_ID) && !owner.equals(TOKEN_2022_PROGRAM_ID)) {
    throw new Error(`${address.toBase58()} is not owned by a token program`);
  }
  if (data.length < BASE_MINT_SIZE) throw new Error(`${address.toBase58()} is not a mint`);

  const base = new Reader(data);
  const hasMintAuthority = base.u32() === 1;
  const mintAuthorityKey = base.key();
  const supply = base.u64();
  const decimals = base.u8();
  if (base.u8() !== 1) throw new Error(`${address.toBase58()} is not an initialized mint`);
  const hasFreezeAuthority = base.u32() === 1;
  const freezeAuthorityKey = base.key();

  const found = extensions(data);
  const state: MintState = {
    address,
    tokenProgram: owner,
    decimals,
    supply,
    mintAuthority: hasMintAuthority ? mintAuthorityKey : null,
    freezeAuthority: hasFreezeAuthority ? freezeAuthorityKey : null,
    multiplier: ONE,
    multiplierValue: 1,
    scaledUiAmount: null,
    transferFee: null,
    transferFeeConfig: null,
    paused: false,
    pauseAuthority: null,
    permanentDelegate: null,
    transferHook: null,
    interestBearing: found.has(EXTENSION.interestBearingConfig),
    refusal: null,
    asOf,
  };

  const hook = found.get(EXTENSION.transferHook);
  if (hook) {
    const reader = new Reader(hook);
    state.transferHook = { authority: reader.optionalKey(), programId: reader.optionalKey() };
  }

  const scaled = found.get(EXTENSION.scaledUiAmount);
  let badMultiplier = false;
  if (scaled) {
    const reader = new Reader(scaled);
    const authority = reader.optionalKey();
    const current = f64(reader);
    const effective = reader.i64();
    const next = f64(reader);
    state.scaledUiAmount = {
      authority,
      multiplier: current.value,
      newMultiplier: next.value,
      newMultiplierEffectiveTimestamp: effective,
    };
    const inForce = decodeMultiplier(asOf.unixTimestamp >= effective ? next.bits : current.bits);
    badMultiplier = inForce === null;
    state.multiplier = inForce ?? ONE;
    state.multiplierValue = multiplierToNumber(state.multiplier);
  }

  const fee = found.get(EXTENSION.transferFeeConfig);
  if (fee) {
    const reader = new Reader(fee);
    const configAuthority = reader.optionalKey();
    const withdrawWithheldAuthority = reader.optionalKey();
    const withheldAmount = reader.u64();
    const older = feeTier(reader);
    const newer = feeTier(reader);
    state.transferFeeConfig = { configAuthority, withdrawWithheldAuthority, withheldAmount, older, newer };
    const { basisPoints, maximumFee } = asOf.epoch >= newer.epoch ? newer : older;
    state.transferFee = { basisPoints, maximumFee };
  }

  const pausable = found.get(EXTENSION.pausable);
  if (pausable) {
    const reader = new Reader(pausable);
    state.pauseAuthority = reader.optionalKey();
    state.paused = reader.u8() !== 0;
  }

  const delegate = found.get(EXTENSION.permanentDelegate);
  if (delegate) state.permanentDelegate = new Reader(delegate).optionalKey();

  if (state.transferHook?.programId) state.refusal = "TransferHookSet";
  else if (state.interestBearing) state.refusal = "InterestBearingMint";
  else if (badMultiplier) state.refusal = "BadMultiplier";
  return state;
}

/** Reads several mints and the chain clock in one request, so the terms belong to one slot. */
export async function readMints(connection: Connection, addresses: PublicKey[]): Promise<MintState[]> {
  const [clock, ...accounts] = await connection.getMultipleAccountsInfo([CLOCK_SYSVAR, ...addresses]);
  if (!clock) throw new Error("the clock sysvar could not be read");
  const asOf = parseClock(clock.data);
  return addresses.map((address, i) => {
    const account = accounts[i];
    if (!account) throw new Error(`mint ${address.toBase58()} not found`);
    return parseMint(address, account, asOf);
  });
}

export async function readMint(connection: Connection, address: PublicKey): Promise<MintState> {
  const [state] = await readMints(connection, [address]);
  return state!;
}
