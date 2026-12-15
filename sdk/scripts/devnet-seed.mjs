import { Connection, Keypair, PublicKey, sendAndConfirmTransaction, Transaction } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { listBook, newOrderId, placeInstruction, rawAmount, readMints } from "../dist/index.js";

// Leaves a few resting orders on the devnet mock pair from the test maker wallet, so a visitor with one
// wallet has something to fill: nobody can fill an order of their own.

const [rpcUrl, program, lockedMint, publicMint, keys] = process.argv.slice(2);
if (!keys) {
  console.error("usage: devnet-seed.mjs <rpc url> <program id> <locked mint> <public mint> <keys directory>");
  process.exit(1);
}

const OFFERS = [
  ["15", 0.74],
  ["25", 0.78],
  ["40", 0.85],
];
const BIDS = [
  ["10", 0.7],
  ["20", 0.66],
];

const connection = new Connection(rpcUrl, "confirmed");
const programId = new PublicKey(program);
const maker = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${keys}/devnet-smoke-maker.json`, "utf8"))));
const [locked, share] = await readMints(connection, [new PublicKey(lockedMint), new PublicKey(publicMint)]);

const book = await listBook(connection, locked.address, share.address, programId);
const mine = [...book.asks, ...book.bids].filter((order) => order.maker.equals(maker.publicKey));
if (mine.length >= OFFERS.length + BIDS.length) {
  console.log(`${mine.length} orders of ${maker.publicKey.toBase58()} already rest on the pair`);
  process.exit(0);
}

const send = (instruction) =>
  sendAndConfirmTransaction(connection, new Transaction().add(instruction), [maker], { commitment: "confirmed" });

for (const [size, price] of OFFERS) {
  const parBps = Math.round(price * 10_000);
  if (book.asks.some((order) => order.maker.equals(maker.publicKey) && order.parBps === parBps)) continue;
  const signature = await send(
    placeInstruction({ maker: maker.publicKey, giveMint: locked, getMint: share, id: newOrderId(), giveAmount: rawAmount(size, locked), parBps, programId }),
  );
  console.log(`offer of ${size} at ${price}: ${signature}`);
}

for (const [size, price] of BIDS) {
  const parBps = Math.round(10_000 / price);
  if (book.bids.some((order) => order.maker.equals(maker.publicKey) && order.parBps === parBps)) continue;
  const pay = (Number(size) * price).toFixed(6);
  const signature = await send(
    placeInstruction({ maker: maker.publicKey, giveMint: share, getMint: locked, id: newOrderId(), giveAmount: rawAmount(pay, share), parBps, programId }),
  );
  console.log(`bid for ${size} at ${price}: ${signature}`);
}
