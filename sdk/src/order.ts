import { type Connection, type GetProgramAccountsFilter, PublicKey } from "@solana/web3.js";
import { Buffer } from "buffer";
import { Reader, startsWith, u64Bytes } from "./bytes.js";
import { DEFAULT_PROGRAM_ID, DISCRIMINATORS, ORDER_OFFSETS, ORDER_SEED, ORDER_SIZE, VAULT_SEED } from "./constants.js";

export interface Order {
  address: PublicKey;
  vault: PublicKey;
  maker: PublicKey;
  giveMint: PublicKey;
  getMint: PublicKey;
  id: bigint;
  /** Raw units of the give mint still on offer. */
  giveRemaining: bigint;
  /** Unix time after which fills are refused, or zero for no expiry. */
  expiresAt: bigint;
  /** Scaled UI units of the get mint asked per scaled UI unit of the give mint, times 10,000. */
  parBps: number;
  bump: number;
  vaultBump: number;
}

export function orderAddress(maker: PublicKey, id: bigint, programId: PublicKey = DEFAULT_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from(ORDER_SEED), maker.toBuffer(), u64Bytes(id)], programId)[0];
}

export function vaultAddress(order: PublicKey, programId: PublicKey = DEFAULT_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from(VAULT_SEED), order.toBuffer()], programId)[0];
}

/** A random id for a new order. Any u64 the maker has not used for a live order will do. */
export function newOrderId(): bigint {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return new DataView(bytes.buffer).getBigUint64(0, true);
}

export function decodeOrder(address: PublicKey, data: Uint8Array, programId: PublicKey = DEFAULT_PROGRAM_ID): Order {
  if (data.length < ORDER_SIZE || !startsWith(data, DISCRIMINATORS.order)) {
    throw new Error(`${address.toBase58()} is not an order account`);
  }
  const reader = new Reader(data, 8);
  return {
    address,
    vault: vaultAddress(address, programId),
    maker: reader.key(),
    giveMint: reader.key(),
    getMint: reader.key(),
    id: reader.u64(),
    giveRemaining: reader.u64(),
    expiresAt: reader.i64(),
    parBps: reader.u32(),
    bump: reader.u8(),
    vaultBump: reader.u8(),
  };
}

export function isExpired(order: Order, unixTimestamp: bigint): boolean {
  return order.expiresAt !== 0n && unixTimestamp >= order.expiresAt;
}

export async function getOrder(
  connection: Connection,
  address: PublicKey,
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): Promise<Order | null> {
  const account = await connection.getAccountInfo(address);
  if (!account || !account.owner.equals(programId)) return null;
  return decodeOrder(address, account.data, programId);
}

export interface OrderFilter {
  maker?: PublicKey;
  giveMint?: PublicKey;
  getMint?: PublicKey;
  /**
   * Read each vault and report its balance as `giveRemaining`. On by default: the vault decides what
   * can be filled, and the stored figure goes stale if the issuer moves tokens out of a vault.
   */
  readVaults?: boolean;
}

const TOKEN_AMOUNT_OFFSET = 64;

/** Every resting order that matches the filter, emptied vaults left out. */
export async function listOrders(
  connection: Connection,
  filter: OrderFilter = {},
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): Promise<Order[]> {
  const filters: GetProgramAccountsFilter[] = [{ dataSize: ORDER_SIZE }];
  for (const field of ["maker", "giveMint", "getMint"] as const) {
    const key = filter[field];
    if (key) filters.push({ memcmp: { offset: ORDER_OFFSETS[field], bytes: key.toBase58() } });
  }
  const accounts = await connection.getProgramAccounts(programId, { filters });
  const orders = accounts.map(({ pubkey, account }) => decodeOrder(pubkey, account.data, programId));
  if (filter.readVaults === false) return orders;

  for (let start = 0; start < orders.length; start += 100) {
    const batch = orders.slice(start, start + 100);
    const vaults = await connection.getMultipleAccountsInfo(batch.map((order) => order.vault));
    batch.forEach((order, i) => {
      const data = vaults[i]?.data;
      order.giveRemaining = data ? new Reader(data, TOKEN_AMOUNT_OFFSET).u64() : 0n;
    });
  }
  return orders.filter((order) => order.giveRemaining > 0n);
}

export interface Book {
  /** Orders selling `lockedMint` for `publicMint`, cheapest first. */
  asks: Order[];
  /** Orders bidding `publicMint` for `lockedMint`, highest bid first. */
  bids: Order[];
}

/**
 * Both sides of one pair. An ask's `parBps` is public shares asked per locked share-equivalent; a bid's is
 * locked share-equivalents asked per public share, so a lower `parBps` is a higher bid.
 */
export async function listBook(
  connection: Connection,
  lockedMint: PublicKey,
  publicMint: PublicKey,
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): Promise<Book> {
  const [asks, bids] = await Promise.all([
    listOrders(connection, { giveMint: lockedMint, getMint: publicMint }, programId),
    listOrders(connection, { giveMint: publicMint, getMint: lockedMint }, programId),
  ]);
  const byPrice = (a: Order, b: Order) => a.parBps - b.parBps;
  return { asks: asks.sort(byPrice), bids: bids.sort(byPrice) };
}

/** Public shares per locked share-equivalent, whichever way the order faces. */
export function pricePerShare(order: Order, lockedMint: PublicKey): number {
  return order.giveMint.equals(lockedMint) ? order.parBps / 10_000 : 10_000 / order.parBps;
}
