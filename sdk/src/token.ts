import { type AccountMeta, type Connection, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";
import { Reader } from "./bytes.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID } from "./constants.js";

/** A mint and the token program that owns it. `MintState` fits this shape. */
export interface MintRef {
  address: PublicKey;
  tokenProgram: PublicKey;
}

export const writable = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: true });
export const readonly = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: false });

export function associatedTokenAddress(owner: PublicKey, mint: MintRef): PublicKey {
  return PublicKey.findProgramAddressSync(
    [owner.toBuffer(), mint.tokenProgram.toBuffer(), mint.address.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  )[0];
}

/** Opens the owner's associated token account, or does nothing if it is already open. */
export function openTokenAccountInstruction(payer: PublicKey, owner: PublicKey, mint: MintRef): TransactionInstruction {
  return new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [
      writable(payer, true),
      writable(associatedTokenAddress(owner, mint)),
      readonly(owner),
      readonly(mint.address),
      readonly(SystemProgram.programId),
      readonly(mint.tokenProgram),
    ],
    data: Buffer.from([1]),
  });
}

/** Raw balance of the owner's associated token account, zero if it is not open. */
export async function tokenBalance(connection: Connection, owner: PublicKey, mint: MintRef): Promise<bigint> {
  const account = await connection.getAccountInfo(associatedTokenAddress(owner, mint));
  return account ? new Reader(account.data, 64).u64() : 0n;
}
