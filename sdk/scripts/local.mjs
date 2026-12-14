import { Connection, Keypair, sendAndConfirmTransaction, Transaction, TransactionInstruction } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { associatedTokenAddress } from "../dist/index.js";

export const LOCAL = fileURLToPath(new URL("../../.local/validator/", import.meta.url));
export const RPC_URL = process.env.UNDERPAR_RPC_URL ?? "http://127.0.0.1:8899";

export function connect() {
  return new Connection(RPC_URL, "confirmed");
}

/** One of the test wallets the local chain was started with. */
export function localWallet(name) {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${LOCAL}keys/${name}.json`, "utf8"))));
}

export async function send(connection, instructions, ...signers) {
  const tx = new Transaction().add(...instructions);
  return sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
}

/** Token-2022 and the classic program share this instruction. The mint's transfer fee, if any, comes out on arrival. */
export function transferInstruction(mint, from, to, amount) {
  const data = Buffer.alloc(10);
  data.writeUInt8(12, 0);
  data.writeBigUInt64LE(amount, 1);
  data.writeUInt8(mint.decimals, 9);
  return new TransactionInstruction({
    programId: mint.tokenProgram,
    keys: [
      { pubkey: associatedTokenAddress(from, mint), isSigner: false, isWritable: true },
      { pubkey: mint.address, isSigner: false, isWritable: false },
      { pubkey: associatedTokenAddress(to, mint), isSigner: false, isWritable: true },
      { pubkey: from, isSigner: true, isWritable: false },
    ],
    data,
  });
}
