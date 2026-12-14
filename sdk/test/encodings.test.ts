import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cancelInstruction,
  cancelInstructions,
  decodeOrder,
  DEFAULT_PROGRAM_ID,
  DISCRIMINATORS,
  ERRORS,
  errorFromLogs,
  fillInstruction,
  fillInstructions,
  type MintRef,
  ORDER_SIZE,
  orderAddress,
  parseEvents,
  placeInstruction,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  vaultAddress,
} from "../src/index.js";

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const { encodings } = read("./vectors.json");
const idl = read("../src/idl/underpar.json");

const maker = new PublicKey(encodings.maker);
const taker = new PublicKey(encodings.taker);
const id = BigInt(encodings.id);
const giveMint: MintRef = { address: new PublicKey(encodings.giveMint), tokenProgram: TOKEN_2022_PROGRAM_ID };
const getMint: MintRef = { address: new PublicKey(encodings.getMint), tokenProgram: TOKEN_PROGRAM_ID };
const order = {
  address: new PublicKey(encodings.order),
  vault: new PublicKey(encodings.vault),
  maker,
};

function plain(ix: TransactionInstruction) {
  return {
    programId: ix.programId.toBase58(),
    accounts: ix.keys.map((key) => ({ pubkey: key.pubkey.toBase58(), isSigner: key.isSigner, isWritable: key.isWritable })),
    data: Buffer.from(ix.data).toString("hex"),
  };
}

function expected(name: string) {
  const vector = encodings.instructions.find((ix: { name: string }) => ix.name === name);
  return { programId: encodings.programId, accounts: vector.accounts, data: vector.data };
}

describe("addresses", () => {
  it("uses the program id the program was built with", () => {
    expect(DEFAULT_PROGRAM_ID.toBase58()).toBe(encodings.programId);
    expect(DEFAULT_PROGRAM_ID.toBase58()).toBe(idl.address);
  });

  it("derives the order and its vault as the program does", () => {
    expect(orderAddress(maker, id).toBase58()).toBe(encodings.order);
    expect(vaultAddress(order.address).toBase58()).toBe(encodings.vault);
  });
});

describe("instructions", () => {
  it("builds place exactly as Anchor encodes it", () => {
    const ix = placeInstruction({
      maker,
      giveMint,
      getMint,
      id,
      giveAmount: 1_000_000_000n,
      parBps: 9_700,
      expiresAt: 1_800_000_000n,
    });
    expect(plain(ix)).toEqual(expected("place"));
  });

  it("builds fill exactly as Anchor encodes it", () => {
    const params = { taker, order, giveMint, getMint, giveAmount: 123_456_789n, maxPay: (1n << 64n) - 2n };
    expect(plain(fillInstruction(params))).toEqual(expected("fill"));

    // the bundle opens the maker's account for the payment and the taker's for the tokens, then fills
    const bundle = fillInstructions(params).map(plain);
    expect(bundle).toHaveLength(3);
    expect(bundle[0]!.accounts[1]!.pubkey).toBe(expected("fill").accounts[8].pubkey);
    expect(bundle[1]!.accounts[1]!.pubkey).toBe(expected("fill").accounts[6].pubkey);
    expect(bundle[2]).toEqual(expected("fill"));
  });

  it("builds cancel exactly as Anchor encodes it", () => {
    expect(plain(cancelInstruction({ order, giveMint }))).toEqual(expected("cancel"));
    const bundle = cancelInstructions({ order, giveMint }).map(plain);
    expect(bundle).toHaveLength(2);
    expect(bundle[0]!.accounts[1]!.pubkey).toBe(expected("cancel").accounts[4].pubkey);
  });
});

describe("the order account", () => {
  it("decodes what the program stores", () => {
    const data = Buffer.from(encodings.orderAccount, "hex");
    expect(data.length).toBe(ORDER_SIZE);
    expect(decodeOrder(order.address, data)).toEqual({
      address: order.address,
      vault: order.vault,
      maker,
      giveMint: giveMint.address,
      getMint: getMint.address,
      id,
      giveRemaining: 990_000_000n,
      expiresAt: 1_800_000_000n,
      parBps: 9_700,
      bump: 254,
      vaultBump: 253,
    });
  });

  it("refuses an account of another kind", () => {
    const data = Buffer.from(encodings.orderAccount, "hex");
    data[0]! ^= 1;
    expect(() => decodeOrder(order.address, data)).toThrow("is not an order account");
    expect(() => decodeOrder(order.address, data.subarray(0, 100))).toThrow("is not an order account");
  });
});

describe("events", () => {
  it("reads place, fill and cancel from a log and skips bytes another program logged", () => {
    const events = parseEvents(encodings.logs);
    expect(events.map((event) => event.type)).toEqual(["placed", "filled", "cancelled"]);
    expect(events[0]).toEqual({
      type: "placed",
      order: order.address,
      maker,
      giveMint: giveMint.address,
      getMint: getMint.address,
      id,
      giveAmount: 990_000_000n,
      parBps: 9_700,
      expiresAt: 1_800_000_000n,
    });
    expect(events[1]).toEqual({
      type: "filled",
      order: order.address,
      maker,
      taker,
      giveMint: giveMint.address,
      getMint: getMint.address,
      giveAmount: 123_456_789n,
      paid: 1_197_531n,
      received: 1_197_531n,
      giveRemaining: 866_543_211n,
    });
    expect(events[2]).toEqual({ type: "cancelled", order: order.address, maker, returned: 866_543_211n });
  });
});

describe("the IDL", () => {
  it("agrees with the discriminators the client uses", () => {
    const named = (list: { name: string; discriminator: number[] }[], name: string) =>
      list.find((entry) => entry.name === name)!.discriminator;
    expect(DISCRIMINATORS.place).toEqual(named(idl.instructions, "place"));
    expect(DISCRIMINATORS.fill).toEqual(named(idl.instructions, "fill"));
    expect(DISCRIMINATORS.cancel).toEqual(named(idl.instructions, "cancel"));
    expect(DISCRIMINATORS.order).toEqual(named(idl.accounts, "Order"));
    expect(DISCRIMINATORS.placed).toEqual(named(idl.events, "Placed"));
    expect(DISCRIMINATORS.filled).toEqual(named(idl.events, "Filled"));
    expect(DISCRIMINATORS.cancelled).toEqual(named(idl.events, "Cancelled"));
  });

  it("agrees with the error table", () => {
    expect(ERRORS).toEqual(idl.errors.map((e: { code: number; name: string; msg: string }) => ({ code: e.code, name: e.name, message: e.msg })));
    const logs = ["Program log: AnchorError occurred. Error Code: PayAboveMax. Error Number: 6009. Error Message: x."];
    expect(errorFromLogs(logs)?.name).toBe("PayAboveMax");
    expect(errorFromLogs(["Program log: nothing"])).toBeNull();
  });
});
