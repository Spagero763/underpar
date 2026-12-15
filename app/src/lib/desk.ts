"use client";

import { Connection, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { errorFromCode, errorFromLogs, vaultAddress, type MintRef, type Terms } from "@underpar/sdk";
import type { DeskCluster, MintWire, OrderWire } from "./desk-types";
import { chainFor, type Chain } from "./wallet";

export type Stage = "building" | "signing" | "sending" | "confirming";

export interface Mint extends Terms, MintRef {
  wire: MintWire;
}

export function mintOf(wire: MintWire): Mint {
  return {
    wire,
    address: new PublicKey(wire.address),
    tokenProgram: new PublicKey(wire.tokenProgram),
    decimals: wire.decimals,
    multiplier: { mantissa: BigInt(wire.multiplier.mantissa), exponent: wire.multiplier.exponent },
    transferFee: wire.transferFee ? { basisPoints: wire.transferFee.basisPoints, maximumFee: BigInt(wire.transferFee.maximumFee) } : null,
  };
}

export function orderKeys(o: OrderWire, programId: PublicKey) {
  const address = new PublicKey(o.address);
  return { address, vault: vaultAddress(address, programId), maker: new PublicKey(o.maker) };
}

const connections = new Map<DeskCluster, Connection>();

/** A connection that talks to this site's own relay, so the node's address stays on the server. */
export function connectionFor(cluster: DeskCluster): Connection {
  let c = connections.get(cluster);
  if (!c) {
    c = new Connection(`${window.location.origin}/api/rpc?cluster=${cluster}`, { commitment: "confirmed", disableRetryOnRateLimit: true });
    connections.set(cluster, c);
  }
  return c;
}

export class TxError extends Error {
  constructor(
    message: string,
    readonly signature: string | null = null,
  ) {
    super(message);
  }
}

function logsOf(e: unknown): string[] | undefined {
  try {
    const logs = (e as { logs?: unknown } | null)?.logs;
    return Array.isArray(logs) ? (logs as string[]) : undefined;
  } catch {
    return undefined;
  }
}

function explain(e: unknown): string {
  const logs = logsOf(e);
  const own = errorFromLogs(logs);
  if (own) return own.message;
  const text = e instanceof Error ? e.message : String(e);
  const code = /custom program error: 0x([0-9a-f]+)/i.exec(text);
  const named = code ? errorFromCode(parseInt(code[1]!, 16)) : null;
  if (named) return named.message;
  if (/reject|denied|declin|cancel/i.test(text)) return "The wallet declined to sign.";
  if (/insufficient funds|insufficient lamports/i.test(text)) return "The wallet does not hold enough for this.";
  if (/429|rate/i.test(text)) return "The RPC node is rate limiting. Try again in a minute.";
  if (/blockhash not found|block height exceeded/i.test(text)) return "The transaction expired before it landed. Nothing moved; try again.";
  // the chain's own last words, when it gave any, say more than "simulation failed"
  const said = [...(logs ?? text.split("\n"))]
    .reverse()
    .map((l) => /Error Message: (.+)$/.exec(l)?.[1] ?? /Program log: Error: (.+)$/.exec(l)?.[1] ?? /failed: (.+)$/.exec(l)?.[1])
    .find(Boolean);
  if (said) return `The chain refused it before anything moved: ${said.replace(/\.$/, "").slice(0, 160)}.`;
  return text.split("\n")[0]!.slice(0, 220);
}

async function settle(connection: Connection, signature: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    // a throttled status read is not news about the transaction, so it is asked again
    const status = await connection
      .getSignatureStatuses([signature], { searchTransactionHistory: i > 4 })
      .then((r) => r.value[0])
      .catch(() => null);
    if (status?.err) {
      const tx = await connection.getTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => null);
      throw new TxError(explain({ logs: tx?.meta?.logMessages ?? undefined, message: "The transaction failed on chain." }), signature);
    }
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new TxError("The chain did not confirm within a minute. Check the transaction before trying again.", signature);
}

interface SendOptions {
  cluster: DeskCluster;
  sign: (transaction: Uint8Array, chain: Chain) => Promise<Uint8Array>;
  onStage: (stage: Stage) => void;
}

async function sendSigned(bytes: Uint8Array, { cluster, sign, onStage }: SendOptions): Promise<string> {
  const connection = connectionFor(cluster);
  onStage("signing");
  let signed: Uint8Array;
  try {
    signed = await sign(bytes, chainFor(cluster));
  } catch (e) {
    throw new TxError(explain(e));
  }
  onStage("sending");
  let signature: string;
  try {
    signature = await connection.sendRawTransaction(signed, { preflightCommitment: "confirmed", maxRetries: 3 });
  } catch (e) {
    throw new TxError(explain(e));
  }
  onStage("confirming");
  await settle(connection, signature);
  return signature;
}

/** Builds a transaction from instructions, has the wallet sign it, sends it and waits for the chain. */
export async function submit(payer: string, instructions: TransactionInstruction[], options: SendOptions): Promise<string> {
  options.onStage("building");
  const connection = connectionFor(options.cluster);
  let bytes: Uint8Array;
  try {
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: new PublicKey(payer), blockhash, lastValidBlockHeight }).add(...instructions);
    bytes = new Uint8Array(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
  } catch (e) {
    throw new TxError(explain(e));
  }
  return sendSigned(bytes, options);
}

/** The same for a transaction someone else built, handed over as base64. */
export function submitBuilt(base64: string, options: SendOptions): Promise<string> {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return sendSigned(bytes, options);
}
