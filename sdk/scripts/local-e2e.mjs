import assert from "node:assert/strict";
import {
  cancelInstructions,
  fetchEvents,
  fillInstructions,
  getOrder,
  listBook,
  listOrders,
  MAINNET_PAIRS,
  newOrderId,
  orderAddress,
  placeInstruction,
  pricePerShare,
  quoteFill,
  rawAmount,
  readMints,
  resolveConfig,
  tokenBalance,
  transferFee,
  uiAmount,
} from "../dist/index.js";
import { connect, localWallet, RPC_URL, send } from "./local.mjs";

const { programId } = resolveConfig({ cluster: "localnet", rpcUrl: RPC_URL });
const connection = connect();
const maker = localWallet("maker");
const taker = localWallet("taker");
const step = (text) => console.log(`ok  ${text}`);

for (const pair of MAINNET_PAIRS) {
  const [locked, share] = await readMints(connection, [pair.locked, pair.public]);
  const wallClock = BigInt(Math.floor(Date.now() / 1000));
  const drift = locked.asOf.unixTimestamp - wallClock;
  assert.ok(drift > -120n && drift < 120n, `chain clock is ${drift}s from the wall clock`);
  assert.equal(locked.transferFee.basisPoints, 100);
  assert.equal(locked.refusal, null);
  assert.equal(share.transferFee, null);
  step(`${pair.name}: multiplier ${locked.multiplierValue}, fee 100 bps in epoch ${locked.asOf.epoch}, clock within ${drift}s`);

  const balances = async (owner) => [await tokenBalance(connection, owner, locked), await tokenBalance(connection, owner, share)];
  const [makerLocked, makerShare] = await balances(maker.publicKey);
  const [takerLocked, takerShare] = await balances(taker.publicKey);

  // an ask: three share-equivalents at 0.97 of a share
  const id = newOrderId();
  const sent = rawAmount("3", locked);
  await send(connection, [placeInstruction({ maker: maker.publicKey, giveMint: locked, getMint: share, id, giveAmount: sent, parBps: 9_700, programId })], maker);
  const escrowed = sent - transferFee(sent, locked.transferFee);
  const address = orderAddress(maker.publicKey, id, programId);
  let order = await getOrder(connection, address, programId);
  assert.equal(order.giveRemaining, escrowed);
  step(`placed ${uiAmount(escrowed, locked)} share-equivalents at 0.97`);

  let book = await listBook(connection, pair.locked, pair.public, programId);
  const listed = book.asks.find((ask) => ask.address.equals(address));
  assert.ok(listed, "the ask is in the book");
  assert.equal(pricePerShare(listed, pair.locked), 0.97);
  const mine = await listOrders(connection, { maker: maker.publicKey }, programId);
  assert.ok(mine.some((o) => o.address.equals(address)));
  step(`the book lists it (${book.asks.length} ask, ${book.bids.length} bid)`);

  // a partial fill of one share-equivalent
  const piece = rawAmount("1", locked);
  const quote = quoteFill(order.parBps, piece, locked, share);
  assert.equal(quote.due, rawAmount("0.97", share));
  await send(connection, fillInstructions({ taker: taker.publicKey, order, giveMint: locked, getMint: share, giveAmount: piece, maxPay: quote.pay, programId }), taker);
  assert.equal((await balances(maker.publicKey))[1], makerShare + quote.due);
  assert.deepEqual(await balances(taker.publicKey), [takerLocked + quote.takerReceives, takerShare - quote.pay]);
  order = await getOrder(connection, address, programId);
  assert.equal(order.giveRemaining, escrowed - piece);
  step(`filled one share-equivalent for ${uiAmount(quote.pay, share)} of a share`);

  // a bid the other way: one share bidding for 1.5 share-equivalents, filled whole, so it closes
  const bidId = newOrderId();
  const one = rawAmount("1", share);
  await send(connection, [placeInstruction({ maker: maker.publicKey, giveMint: share, getMint: locked, id: bidId, giveAmount: one, parBps: 15_000, programId })], maker);
  const bid = await getOrder(connection, orderAddress(maker.publicKey, bidId, programId), programId);
  book = await listBook(connection, pair.locked, pair.public, programId);
  assert.ok(book.bids.some((b) => b.address.equals(bid.address)));
  const bidQuote = quoteFill(bid.parBps, one, share, locked);
  const before = await tokenBalance(connection, maker.publicKey, locked);
  await send(connection, fillInstructions({ taker: taker.publicKey, order: bid, giveMint: share, getMint: locked, giveAmount: one, maxPay: bidQuote.pay, programId }), taker);
  assert.equal((await tokenBalance(connection, maker.publicKey, locked)) - before, bidQuote.due);
  assert.equal(await getOrder(connection, bid.address, programId), null);
  assert.equal(await connection.getAccountInfo(bid.vault), null);
  step(`bid filled whole and closed: maker received ${uiAmount(bidQuote.due, locked)} share-equivalents, taker sent ${uiAmount(bidQuote.pay, locked)}`);

  // cancel the rest of the ask
  const left = order.giveRemaining;
  const beforeCancel = await tokenBalance(connection, maker.publicKey, locked);
  await send(connection, cancelInstructions({ order, giveMint: locked, programId }), maker);
  assert.equal((await tokenBalance(connection, maker.publicKey, locked)) - beforeCancel, left - transferFee(left, locked.transferFee));
  assert.equal(await getOrder(connection, address, programId), null);
  assert.equal(await connection.getAccountInfo(order.vault), null);
  step("cancelled the rest; order and vault are closed");

  const events = (await fetchEvents(connection, { limit: 5, programId })).map(({ event }) => event.type);
  assert.deepEqual(events, ["cancelled", "filled", "placed", "filled", "placed"]);
  step("history reads back as place, fill, place, fill, cancel");
  assert.equal(makerLocked > 0n, true);
}
console.log("local chain: place, list, fill and cancel work through the sdk on both pairs");
