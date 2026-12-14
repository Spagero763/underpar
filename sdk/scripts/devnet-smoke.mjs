import { Connection, Keypair, PublicKey, sendAndConfirmTransaction, Transaction } from "@solana/web3.js";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import {
  cancelInstructions,
  fillInstructions,
  getOrder,
  listBook,
  newOrderId,
  orderAddress,
  placeInstruction,
  quoteFill,
  rawAmount,
  readMints,
  tokenBalance,
  U64_MAX,
} from "../dist/index.js";

const [rpcUrl, program, lockedMint, publicMint, keys, out] = process.argv.slice(2);
if (!out) {
  console.error("usage: devnet-smoke.mjs <rpc url> <program id> <locked mint> <public mint> <keys directory> <output file>");
  process.exit(1);
}

const connection = new Connection(rpcUrl, "confirmed");
const programId = new PublicKey(program);
const throwaway = (name) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${keys}/${name}.json`, "utf8"))));
const maker = throwaway("devnet-smoke-maker");
const taker = throwaway("devnet-smoke-taker");
const send = (instructions, signer) =>
  sendAndConfirmTransaction(connection, new Transaction().add(...instructions), [signer], { commitment: "confirmed" });

const [locked, share] = await readMints(connection, [new PublicKey(lockedMint), new PublicKey(publicMint)]);

// the mock pair has to carry the terms of the real one, or the test proves nothing about it
assert.equal(locked.decimals, 9);
assert.deepEqual(locked.transferFee, { basisPoints: 100, maximumFee: U64_MAX });
assert.equal(locked.multiplierValue, 10);
assert.equal(share.decimals, 6);
assert.equal(share.transferFee, null);
assert.equal(share.multiplierValue, 1);
for (const mint of [locked, share]) {
  assert.ok(mint.pauseAuthority && !mint.paused, "pausable, not paused");
  assert.ok(mint.permanentDelegate, "permanent delegate");
  assert.ok(mint.freezeAuthority, "freeze authority");
  assert.ok(mint.transferHook && mint.transferHook.programId === null, "transfer hook extension with no program");
  assert.equal(mint.refusal, null);
}

const id = newOrderId();
const place = await send(
  [placeInstruction({ maker: maker.publicKey, giveMint: locked, getMint: share, id, giveAmount: rawAmount("2", locked), parBps: 9_700, programId })],
  maker,
);
const address = orderAddress(maker.publicKey, id, programId);
let order = await getOrder(connection, address, programId);
assert.equal(order.giveRemaining, rawAmount("1.98", locked));
const book = await listBook(connection, locked.address, share.address, programId);
assert.ok(book.asks.some((ask) => ask.address.equals(address)), "the order is in the book");

const piece = rawAmount("1", locked);
const quote = quoteFill(order.parBps, piece, locked, share);
const makerBefore = await tokenBalance(connection, maker.publicKey, share);
const fill = await send(
  fillInstructions({ taker: taker.publicKey, order, giveMint: locked, getMint: share, giveAmount: piece, maxPay: quote.pay, programId }),
  taker,
);
assert.equal((await tokenBalance(connection, maker.publicKey, share)) - makerBefore, rawAmount("0.97", share));
order = await getOrder(connection, address, programId);
assert.equal(order.giveRemaining, rawAmount("0.98", locked));

const cancel = await send(cancelInstructions({ order, giveMint: locked, programId }), maker);
assert.equal(await getOrder(connection, address, programId), null);
assert.equal(await connection.getAccountInfo(order.vault), null);

writeFileSync(out, `${JSON.stringify({ order: address.toBase58(), place, fill, cancel }, null, 2)}\n`);
console.log("place, fill and cancel went through on the mock pair");
