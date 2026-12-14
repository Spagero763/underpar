import { type Connection, type GetProgramAccountsFilter, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROGRAM_ID,
  isExpired,
  listBook,
  listOrders,
  ORDER_SIZE,
  orderAddress,
  pricePerShare,
  resolveConfig,
  explorerUrl,
  vaultAddress,
} from "../src/index.js";

const { encodings } = JSON.parse(readFileSync(new URL("./vectors.json", import.meta.url), "utf8"));
const template = Buffer.from(encodings.orderAccount, "hex");

const key = (byte: number) => new PublicKey(new Uint8Array(32).fill(byte));
const LOCKED = key(1);
const PUBLIC = key(2);
const OTHER = key(3);
const ALICE = key(10);
const BOB = key(11);

interface Stored {
  owner: PublicKey;
  data: Buffer;
}

/** Just enough of an RPC node to answer the two calls the listing makes, filters applied as a node applies them. */
class Chain {
  accounts = new Map<string, Stored>();
  requests = 0;

  rest(maker: PublicKey, id: bigint, giveMint: PublicKey, getMint: PublicKey, parBps: number, stored: bigint, inVault = stored) {
    const address = orderAddress(maker, id);
    const data = Buffer.from(template);
    data.set(maker.toBytes(), 8);
    data.set(giveMint.toBytes(), 40);
    data.set(getMint.toBytes(), 72);
    data.writeBigUInt64LE(id, 104);
    data.writeBigUInt64LE(stored, 112);
    data.writeBigInt64LE(0n, 120);
    data.writeUInt32LE(parBps, 128);
    this.accounts.set(address.toBase58(), { owner: DEFAULT_PROGRAM_ID, data });

    const vault = Buffer.alloc(187);
    vault.writeBigUInt64LE(inVault, 64);
    this.accounts.set(vaultAddress(address).toBase58(), { owner: key(99), data: vault });
    return address;
  }

  get connection(): Connection {
    const matches = (data: Buffer, filter: GetProgramAccountsFilter) => {
      if ("dataSize" in filter) return data.length === filter.dataSize;
      if (!("memcmp" in filter)) return true;
      const wanted = new PublicKey(filter.memcmp.bytes).toBytes();
      return data.subarray(filter.memcmp.offset, filter.memcmp.offset + wanted.length).equals(wanted);
    };
    return {
      getProgramAccounts: async (programId: PublicKey, config: { filters: GetProgramAccountsFilter[] }) => {
        this.requests += 1;
        return [...this.accounts]
          .filter(([, account]) => account.owner.equals(programId))
          .filter(([, account]) => config.filters.every((filter) => matches(account.data, filter)))
          .map(([address, account]) => ({ pubkey: new PublicKey(address), account }));
      },
      getMultipleAccountsInfo: async (addresses: PublicKey[]) => {
        this.requests += 1;
        expect(addresses.length).toBeLessThanOrEqual(100);
        return addresses.map((address) => this.accounts.get(address.toBase58()) ?? null);
      },
    } as unknown as Connection;
  }
}

describe("listing orders", () => {
  const chain = new Chain();
  const ask97 = chain.rest(ALICE, 1n, LOCKED, PUBLIC, 9_700, 500n);
  const ask95 = chain.rest(BOB, 2n, LOCKED, PUBLIC, 9_500, 300n);
  const bid = chain.rest(ALICE, 3n, PUBLIC, LOCKED, 15_000, 2_000_000n);
  const betterBid = chain.rest(BOB, 4n, PUBLIC, LOCKED, 12_500, 1_000_000n);
  const elsewhere = chain.rest(BOB, 5n, OTHER, PUBLIC, 9_000, 7n);
  // the issuer has taken part of this vault and all of the next
  const pulled = chain.rest(ALICE, 6n, LOCKED, PUBLIC, 9_900, 800n, 200n);
  chain.rest(BOB, 7n, LOCKED, PUBLIC, 9_100, 800n, 0n);

  const addresses = (orders: { address: PublicKey }[]) => orders.map((order) => order.address.toBase58()).sort();
  const these = (...keys: PublicKey[]) => keys.map((k) => k.toBase58()).sort();

  it("lists everything that still holds tokens", async () => {
    const all = await listOrders(chain.connection);
    expect(addresses(all)).toEqual(these(ask97, ask95, bid, betterBid, elsewhere, pulled));
    expect(all.every((order) => order.address.equals(orderAddress(order.maker, order.id)))).toBe(true);
  });

  it("filters by maker and by mint pair", async () => {
    expect(addresses(await listOrders(chain.connection, { maker: ALICE }))).toEqual(these(ask97, bid, pulled));
    const asks = await listOrders(chain.connection, { giveMint: LOCKED, getMint: PUBLIC });
    expect(addresses(asks)).toEqual(these(ask97, ask95, pulled));
    expect(addresses(await listOrders(chain.connection, { getMint: PUBLIC, maker: BOB }))).toEqual(these(ask95, elsewhere));
    expect(await listOrders(chain.connection, { giveMint: OTHER, getMint: LOCKED })).toEqual([]);
  });

  it("reports what the vault holds, not the stored figure", async () => {
    const [order] = (await listOrders(chain.connection, { maker: ALICE })).filter((o) => o.address.equals(pulled));
    expect(order!.giveRemaining).toBe(200n);
    const stored = await listOrders(chain.connection, { maker: ALICE, readVaults: false });
    expect(stored.find((o) => o.address.equals(pulled))!.giveRemaining).toBe(800n);
  });

  it("orders the book from the best price on each side", async () => {
    const book = await listBook(chain.connection, LOCKED, PUBLIC);
    expect(book.asks.map((order) => order.parBps)).toEqual([9_500, 9_700, 9_900]);
    expect(book.bids.map((order) => order.parBps)).toEqual([12_500, 15_000]);
    expect(book.asks.map((order) => pricePerShare(order, LOCKED))).toEqual([0.95, 0.97, 0.99]);
    expect(book.bids.map((order) => pricePerShare(order, LOCKED))).toEqual([0.8, 10_000 / 15_000]);
  });

  it("reads vaults a hundred at a time", async () => {
    const crowded = new Chain();
    for (let i = 0; i < 230; i++) crowded.rest(ALICE, BigInt(i), LOCKED, PUBLIC, 9_000 + i, 1n);
    const orders = await listOrders(crowded.connection, { giveMint: LOCKED });
    expect(orders).toHaveLength(230);
    expect(crowded.requests).toBe(1 + 3);
  });
});

describe("expiry", () => {
  it("is over from the stated second on, and never for zero", () => {
    const order = { expiresAt: 1_000n } as Parameters<typeof isExpired>[0];
    expect(isExpired(order, 999n)).toBe(false);
    expect(isExpired(order, 1_000n)).toBe(true);
    expect(isExpired({ ...order, expiresAt: 0n }, 10n ** 12n)).toBe(false);
  });
});

describe("configuration", () => {
  it("takes arguments first, then the environment, then the defaults", () => {
    expect(resolveConfig()).toEqual({ cluster: "devnet", rpcUrl: "https://api.devnet.solana.com", programId: DEFAULT_PROGRAM_ID });

    process.env.NEXT_PUBLIC_UNDERPAR_CLUSTER = "localnet";
    process.env.UNDERPAR_PROGRAM_ID = OTHER.toBase58();
    try {
      expect(resolveConfig()).toEqual({ cluster: "localnet", rpcUrl: "http://127.0.0.1:8899", programId: OTHER });
      const explicit = resolveConfig({ cluster: "mainnet-beta", rpcUrl: "https://rpc.example", programId: LOCKED.toBase58() });
      expect(explicit).toEqual({ cluster: "mainnet-beta", rpcUrl: "https://rpc.example", programId: LOCKED });
    } finally {
      delete process.env.NEXT_PUBLIC_UNDERPAR_CLUSTER;
      delete process.env.UNDERPAR_PROGRAM_ID;
    }
    expect(() => resolveConfig({ cluster: "testnet" })).toThrow("unknown cluster");
    expect(ORDER_SIZE).toBe(template.length);
  });

  it("links to the explorer for each cluster", () => {
    expect(explorerUrl("address", "abc", "mainnet-beta")).toBe("https://explorer.solana.com/address/abc");
    expect(explorerUrl("tx", "abc", "devnet")).toBe("https://explorer.solana.com/tx/abc?cluster=devnet");
    expect(explorerUrl("tx", "abc", "localnet")).toBe(
      "https://explorer.solana.com/tx/abc?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A8899",
    );
  });
});
