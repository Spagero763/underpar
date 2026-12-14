import { PublicKey, SystemProgram } from "@solana/web3.js";
import { MAINNET_PAIRS, openTokenAccountInstruction, rawAmount, readMints, tokenBalance, uiAmount } from "../dist/index.js";
import { connect, localWallet, send, transferInstruction } from "./local.mjs";

const [address, units = "100"] = process.argv.slice(2);
if (!address) {
  console.error("usage: local-fund.mjs <address> [share-equivalents of each token, default 100]");
  process.exit(1);
}

const recipient = new PublicKey(address);
const treasury = localWallet("treasury");
const connection = connect();
const mints = await readMints(connection, MAINNET_PAIRS.flatMap((pair) => [pair.locked, pair.public]));

await send(
  connection,
  [SystemProgram.transfer({ fromPubkey: treasury.publicKey, toPubkey: recipient, lamports: 10_000_000_000 })],
  treasury,
);
for (const mint of mints) {
  const amount = rawAmount(units, mint);
  await send(
    connection,
    [
      openTokenAccountInstruction(treasury.publicKey, recipient, mint),
      transferInstruction(mint, treasury.publicKey, recipient, amount),
    ],
    treasury,
  );
  const held = await tokenBalance(connection, recipient, mint);
  console.log(`${mint.address.toBase58()}  ${uiAmount(held, mint)} share-equivalents held`);
}
console.log(`${recipient.toBase58()} funded with 10 SOL and ${units} of each token, less the transfer fee where a mint charges one`);
