import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { associatedTokenAddress, openTokenAccountInstruction, rawAmount, readMints, tokenBalance, type MintState } from "@underpar/sdk";
import { deployment } from "@/server/chain";
import { fail } from "@/server/respond";
import { isAddress } from "@/lib/address";
import type { FaucetReply } from "@/lib/faucet-types";

export const dynamic = "force-dynamic";

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const SOL = 0.02;
const SHARE_EQ = "100";
const SHARES = "100";
const PER_IP = 4;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// Held in memory, so a fresh server instance forgets them. The balance check below does not forget:
// an address that already holds the test tokens is turned away whatever instance answers.
const byIp = new Map<string, number[]>();
const byAddress = new Map<string, number>();

function issuer(): Keypair | null {
  const text = process.env.UNDERPAR_DEVNET_FAUCET_KEY;
  if (!text) return null;
  try {
    const bytes = JSON.parse(text) as unknown;
    if (!Array.isArray(bytes) || bytes.length !== 64 || bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) return null;
    return Keypair.fromSecretKey(Uint8Array.from(bytes as number[]));
  } catch {
    return null;
  }
}

function mintTo(mint: MintState, destination: PublicKey, authority: PublicKey, amount: bigint): TransactionInstruction {
  const data = Buffer.alloc(9);
  data.writeUInt8(7, 0);
  data.writeBigUInt64LE(amount, 1);
  return new TransactionInstruction({
    programId: mint.tokenProgram,
    keys: [
      { pubkey: mint.address, isSigner: false, isWritable: true },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    data,
  });
}

export async function POST(req: NextRequest) {
  const d = deployment();
  if (!d.deployed || d.cluster !== "devnet") return fail(403, "the faucet runs on devnet only");
  if (process.env.UNDERPAR_OFFLINE === "1") return fail(503, "live calls are switched off");
  const key = issuer();
  if (!key) return fail(503, "no faucet is configured on this server");

  let address: unknown;
  try {
    address = ((await req.json()) as { address?: unknown }).address;
  } catch {
    return fail(400, "not JSON");
  }
  if (typeof address !== "string" || !isAddress(address)) return fail(400, "not a Solana address");

  const now = Date.now();
  const ip = (req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0]!.trim();
  const recent = (byIp.get(ip) ?? []).filter((t) => now - t < HOUR);
  if (recent.length >= PER_IP) return fail(429, "this connection has asked too often; try again in an hour");
  if (now - (byAddress.get(address) ?? 0) < DAY) return fail(429, "this address was funded in the last day");

  try {
    const connection = new Connection(d.rpcUrl, "confirmed");
    if ((await connection.getGenesisHash()) !== DEVNET_GENESIS) return fail(403, "the faucet runs on devnet only");

    const owner = new PublicKey(address);
    const m = d.mints.mock;
    if (!m) return fail(503, "no test mints are recorded");
    const [locked, share] = (await readMints(connection, [new PublicKey(m.locked), new PublicKey(m.share)])) as [MintState, MintState];
    const lockedAmount = rawAmount(SHARE_EQ, locked);
    const shareAmount = rawAmount(SHARES, share);
    if (lockedAmount === null || shareAmount === null) return fail(502, "the test mints could not be read");

    const [held, lamports] = await Promise.all([tokenBalance(connection, owner, locked), connection.getBalance(owner)]);
    if (held >= lockedAmount / 2n && lamports >= (SOL * LAMPORTS_PER_SOL) / 2) {
      return fail(429, "this address already holds test SOL and test tokens");
    }

    byIp.set(ip, [...recent, now]);
    byAddress.set(address, now);
    if (byAddress.size > 5000) for (const [k, t] of byAddress) if (now - t > DAY) byAddress.delete(k);
    if (byIp.size > 5000) for (const [k, t] of byIp) if (t.every((x) => now - x > HOUR)) byIp.delete(k);

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: key.publicKey, blockhash, lastValidBlockHeight }).add(
      SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: owner, lamports: Math.round(SOL * LAMPORTS_PER_SOL) }),
      openTokenAccountInstruction(key.publicKey, owner, locked),
      openTokenAccountInstruction(key.publicKey, owner, share),
      mintTo(locked, associatedTokenAddress(owner, locked), key.publicKey, lockedAmount),
      mintTo(share, associatedTokenAddress(owner, share), key.publicKey, shareAmount),
    );
    tx.sign(key);
    const signature = await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed", maxRetries: 3 });
    const reply: FaucetReply = { signature, sol: SOL, shareEq: Number(SHARE_EQ), shares: Number(SHARES) };
    return NextResponse.json(reply, { headers: { "cache-control": "no-store" } });
  } catch {
    // the reason is left out on purpose: an error from a signing path must never reach a response or a log
    return fail(502, "the faucet could not send just now");
  }
}
