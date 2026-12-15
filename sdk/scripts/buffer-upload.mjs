import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { readFileSync } from "node:fs";

// Writes a program into an upload buffer that already exists, a few transactions a second, and repeats
// until the buffer matches the file. A public RPC drops most of what `solana program deploy` sends at once.

const [rpcUrl, programFile, bufferKeyFile, payerKeyFile] = process.argv.slice(2);
if (!payerKeyFile) {
  console.error("usage: buffer-upload.mjs <rpc url> <program .so> <buffer keypair> <payer keypair>");
  process.exit(1);
}

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const HEADER = 37;
const CHUNK = 1000;
const PER_SECOND = Number(process.env.UNDERPAR_UPLOAD_RATE ?? 3);
const SETTLE_MS = 20_000;
const MAX_PASSES = 40;

const key = (file) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
const payer = key(payerKeyFile);
const buffer = key(bufferKeyFile).publicKey;
const program = readFileSync(programFile);
const connection = new Connection(rpcUrl, "confirmed");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function write(offset) {
  const bytes = program.subarray(offset, offset + CHUNK);
  const data = Buffer.alloc(16 + bytes.length);
  data.writeUInt32LE(1, 0);
  data.writeUInt32LE(offset, 4);
  data.writeBigUInt64LE(BigInt(bytes.length), 8);
  bytes.copy(data, 16);
  return new TransactionInstruction({
    programId: LOADER,
    keys: [
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
    ],
    data,
  });
}

async function missing() {
  const account = await connection.getAccountInfo(buffer);
  if (!account) throw new Error(`no buffer at ${buffer.toBase58()}`);
  const stored = account.data.subarray(HEADER);
  if (stored.length < program.length) throw new Error("the buffer is smaller than the program");
  const offsets = [];
  for (let offset = 0; offset < program.length; offset += CHUNK) {
    if (!program.subarray(offset, offset + CHUNK).equals(stored.subarray(offset, offset + CHUNK))) offsets.push(offset);
  }
  return offsets;
}

const total = Math.ceil(program.length / CHUNK);
for (let pass = 1; pass <= MAX_PASSES; pass++) {
  const offsets = await missing();
  console.log(`pass ${pass}: ${total - offsets.length} of ${total} pieces written`);
  if (offsets.length === 0) process.exit(0);

  let blockhash = await connection.getLatestBlockhash();
  let stamped = Date.now();
  for (const offset of offsets) {
    if (Date.now() - stamped > 30_000) {
      blockhash = await connection.getLatestBlockhash();
      stamped = Date.now();
    }
    const tx = new Transaction({ feePayer: payer.publicKey, ...blockhash }).add(write(offset));
    tx.sign(payer);
    try {
      await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 });
    } catch (e) {
      console.log(`  piece at ${offset} not sent: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    }
    await sleep(1000 / PER_SECOND);
  }
  await sleep(SETTLE_MS);
}
console.error("the buffer is still incomplete: run this again");
process.exit(1);
