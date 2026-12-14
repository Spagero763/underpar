import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { associatedTokenAddress, MAINNET_PAIRS, parseMint, uiAmount } from "../dist/index.js";

const [out, fixtures] = process.argv.slice(2);
if (!out || !fixtures) {
  console.error("usage: local-genesis.mjs <output directory> <fixtures directory>");
  process.exit(1);
}

const SOL = 1_000_000_000n;
const RENT_EPOCH = "18446744073709551615";
// share-equivalents of each locked token and shares of each public one
const HOLDINGS = { treasury: 100_000n, maker: 1_000n, taker: 1_000n };

const EXTENSION = { transferFeeAmount: 2, immutableOwner: 7, transferHookAccount: 15, pausableAccount: 27 };

function wallet(name) {
  const path = join(out, "keys", `${name}.json`);
  if (!existsSync(path)) {
    writeFileSync(path, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
    chmodSync(path, 0o600);
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8")))).publicKey;
}

// rentEpoch is the largest u64, which JSON numbers cannot hold, so the file is written as text
function write(address, owner, lamports, data) {
  const text = `{"pubkey":"${address.toBase58()}","account":{"lamports":${lamports},"data":["${Buffer.from(data).toString("base64")}","base64"],"owner":"${owner.toBase58()}","executable":false,"rentEpoch":${RENT_EPOCH},"space":${data.length}}}\n`;
  writeFileSync(join(out, "accounts", `${address.toBase58()}.json`), text);
}

function rentFor(size) {
  return BigInt(128 + size) * 6_960n;
}

/** A token account as the associated token program lays it out for this mint. */
function tokenAccount(mint, owner, amount) {
  const extensions = [[EXTENSION.immutableOwner, 0]];
  if (mint.transferFeeConfig) extensions.push([EXTENSION.transferFeeAmount, 8]);
  if (mint.transferHook) extensions.push([EXTENSION.transferHookAccount, 1]);
  if (mint.pauseAuthority) extensions.push([EXTENSION.pausableAccount, 0]);

  const size = 166 + extensions.reduce((total, [, length]) => total + 4 + length, 0);
  const data = Buffer.alloc(size);
  data.set(mint.address.toBytes(), 0);
  data.set(owner.toBytes(), 32);
  data.writeBigUInt64LE(amount, 64);
  data.writeUInt8(1, 108);
  data.writeUInt8(2, 165);
  let at = 166;
  for (const [type, length] of extensions) {
    data.writeUInt16LE(type, at);
    data.writeUInt16LE(length, at + 2);
    at += 4 + length;
  }
  return data;
}

rmSync(join(out, "accounts"), { recursive: true, force: true });
mkdirSync(join(out, "accounts"), { recursive: true });
mkdirSync(join(out, "keys"), { recursive: true, mode: 0o700 });

// the mint accounts go in byte for byte as they were read on mainnet
const clock = { slot: 0n, epoch: 0n, unixTimestamp: BigInt(Math.floor(Date.now() / 1000)) };
const mints = new Map();
for (const pair of MAINNET_PAIRS) {
  for (const address of [pair.locked, pair.public]) {
    const text = readFileSync(join(fixtures, `${address.toBase58()}.json`), "utf8");
    writeFileSync(join(out, "accounts", `${address.toBase58()}.json`), text);
    const { account } = JSON.parse(text.replace(RENT_EPOCH, "0"));
    const data = Buffer.from(account.data[0], "base64");
    mints.set(address.toBase58(), parseMint(address, { owner: new PublicKey(account.owner), data }, clock));
  }
}

const wallets = {};
for (const [name, units] of Object.entries(HOLDINGS)) {
  const owner = wallet(name);
  wallets[name] = owner.toBase58();
  if (name !== "treasury") write(owner, SystemProgram.programId, 100n * SOL, Buffer.alloc(0));
  for (const mint of mints.values()) {
    // raw units that show as `units` at the multiplier in force today
    const one = 10n ** BigInt(mint.decimals);
    const raw = (units * one * 1_000_000n) / BigInt(Math.round(uiAmount(one, mint) * 1_000_000));
    const data = tokenAccount(mint, owner, raw);
    write(associatedTokenAddress(owner, mint), mint.tokenProgram, rentFor(data.length), data);
  }
}

const pairs = MAINNET_PAIRS.map((pair) => ({ name: pair.name, locked: pair.locked.toBase58(), public: pair.public.toBase58() }));
writeFileSync(join(out, "addresses.json"), `${JSON.stringify({ wallets, pairs }, null, 2)}\n`);
console.log(wallets.treasury);
