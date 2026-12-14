import { type PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";
import { DEFAULT_PROGRAM_ID, DISCRIMINATORS } from "./constants.js";
import { orderAddress, vaultAddress, type Order } from "./order.js";
import { associatedTokenAddress, type MintRef, openTokenAccountInstruction, readonly, writable } from "./token.js";

function encode(discriminator: readonly number[], size: number, write: (view: DataView) => void): Buffer {
  const data = new Uint8Array(8 + size);
  data.set(discriminator);
  write(new DataView(data.buffer, 8));
  return Buffer.from(data);
}

export interface PlaceParams {
  maker: PublicKey;
  giveMint: MintRef;
  getMint: MintRef;
  /** Unique per maker among live orders. `newOrderId()` picks one at random. */
  id: bigint;
  /** Raw units sent to escrow. With a transfer fee on the give mint, less than this arrives. */
  giveAmount: bigint;
  parBps: number;
  /** Unix time after which fills are refused. Zero or omitted for no expiry. */
  expiresAt?: bigint;
  /** Where the tokens come from. The maker's associated token account when omitted. */
  makerGiveAccount?: PublicKey;
  programId?: PublicKey;
}

export function placeInstruction(params: PlaceParams): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_PROGRAM_ID;
  const order = orderAddress(params.maker, params.id, programId);
  return new TransactionInstruction({
    programId,
    keys: [
      writable(params.maker, true),
      writable(order),
      writable(vaultAddress(order, programId)),
      readonly(params.giveMint.address),
      readonly(params.getMint.address),
      writable(params.makerGiveAccount ?? associatedTokenAddress(params.maker, params.giveMint)),
      readonly(params.giveMint.tokenProgram),
      readonly(SystemProgram.programId),
    ],
    data: encode(DISCRIMINATORS.place, 28, (view) => {
      view.setBigUint64(0, params.id, true);
      view.setBigUint64(8, params.giveAmount, true);
      view.setUint32(16, params.parBps, true);
      view.setBigInt64(20, params.expiresAt ?? 0n, true);
    }),
  });
}

export interface FillParams {
  taker: PublicKey;
  order: Pick<Order, "address" | "vault" | "maker">;
  giveMint: MintRef;
  getMint: MintRef;
  /** Raw units to take out of the vault. */
  giveAmount: bigint;
  /** The most the taker will send, transfer fee included. `quoteFill(...).pay` is the exact figure. */
  maxPay: bigint;
  /** Where the bought tokens go. The taker's associated token account when omitted. */
  takerGiveAccount?: PublicKey;
  /** Where the payment comes from. The taker's associated token account when omitted. */
  takerGetAccount?: PublicKey;
  programId?: PublicKey;
}

export function fillInstruction(params: FillParams): TransactionInstruction {
  const { taker, order, giveMint, getMint } = params;
  return new TransactionInstruction({
    programId: params.programId ?? DEFAULT_PROGRAM_ID,
    keys: [
      readonly(taker, true),
      writable(order.maker),
      writable(order.address),
      writable(order.vault),
      writable(giveMint.address),
      readonly(getMint.address),
      writable(params.takerGiveAccount ?? associatedTokenAddress(taker, giveMint)),
      writable(params.takerGetAccount ?? associatedTokenAddress(taker, getMint)),
      writable(associatedTokenAddress(order.maker, getMint)),
      readonly(giveMint.tokenProgram),
      readonly(getMint.tokenProgram),
    ],
    data: encode(DISCRIMINATORS.fill, 16, (view) => {
      view.setBigUint64(0, params.giveAmount, true);
      view.setBigUint64(8, params.maxPay, true);
    }),
  });
}

/**
 * A fill with the two accounts it needs opened first if they are missing: the maker's account for the
 * payment and the taker's account for the tokens. The taker pays their rent only when they do not exist.
 */
export function fillInstructions(params: FillParams): TransactionInstruction[] {
  const instructions = [openTokenAccountInstruction(params.taker, params.order.maker, params.getMint)];
  if (!params.takerGiveAccount) {
    instructions.push(openTokenAccountInstruction(params.taker, params.taker, params.giveMint));
  }
  return [...instructions, fillInstruction(params)];
}

export interface CancelParams {
  order: Pick<Order, "address" | "vault" | "maker">;
  giveMint: MintRef;
  /** Where the tokens return to. The maker's associated token account when omitted. */
  makerGiveAccount?: PublicKey;
  programId?: PublicKey;
}

export function cancelInstruction(params: CancelParams): TransactionInstruction {
  const { order, giveMint } = params;
  return new TransactionInstruction({
    programId: params.programId ?? DEFAULT_PROGRAM_ID,
    keys: [
      writable(order.maker, true),
      writable(order.address),
      writable(order.vault),
      writable(giveMint.address),
      writable(params.makerGiveAccount ?? associatedTokenAddress(order.maker, giveMint)),
      readonly(giveMint.tokenProgram),
    ],
    data: encode(DISCRIMINATORS.cancel, 0, () => {}),
  });
}

/** A cancel that reopens the maker's token account first if it was closed in the meantime. */
export function cancelInstructions(params: CancelParams): TransactionInstruction[] {
  const open = params.makerGiveAccount ? [] : [openTokenAccountInstruction(params.order.maker, params.order.maker, params.giveMint)];
  return [...open, cancelInstruction(params)];
}
