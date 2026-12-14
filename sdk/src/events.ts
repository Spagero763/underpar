import { type Connection, PublicKey } from "@solana/web3.js";
import { Buffer } from "buffer";
import { Reader, startsWith } from "./bytes.js";
import { DEFAULT_PROGRAM_ID, DISCRIMINATORS } from "./constants.js";

export interface PlacedEvent {
  type: "placed";
  order: PublicKey;
  maker: PublicKey;
  giveMint: PublicKey;
  getMint: PublicKey;
  id: bigint;
  /** What reached the vault, after any transfer fee. */
  giveAmount: bigint;
  parBps: number;
  expiresAt: bigint;
}

export interface FilledEvent {
  type: "filled";
  order: PublicKey;
  maker: PublicKey;
  taker: PublicKey;
  giveMint: PublicKey;
  getMint: PublicKey;
  /** What left the vault. */
  giveAmount: bigint;
  /** What the taker sent. */
  paid: bigint;
  /** What the maker's balance rose by. */
  received: bigint;
  giveRemaining: bigint;
}

export interface CancelledEvent {
  type: "cancelled";
  order: PublicKey;
  maker: PublicKey;
  /** What left the vault for the maker. */
  returned: bigint;
}

export type UnderparEvent = PlacedEvent | FilledEvent | CancelledEvent;

const DATA_PREFIX = "Program data: ";

function decodeEvent(bytes: Uint8Array): UnderparEvent | null {
  const r = new Reader(bytes, 8);
  if (startsWith(bytes, DISCRIMINATORS.placed)) {
    return {
      type: "placed",
      order: r.key(),
      maker: r.key(),
      giveMint: r.key(),
      getMint: r.key(),
      id: r.u64(),
      giveAmount: r.u64(),
      parBps: r.u32(),
      expiresAt: r.i64(),
    };
  }
  if (startsWith(bytes, DISCRIMINATORS.filled)) {
    return {
      type: "filled",
      order: r.key(),
      maker: r.key(),
      taker: r.key(),
      giveMint: r.key(),
      getMint: r.key(),
      giveAmount: r.u64(),
      paid: r.u64(),
      received: r.u64(),
      giveRemaining: r.u64(),
    };
  }
  if (startsWith(bytes, DISCRIMINATORS.cancelled)) {
    return { type: "cancelled", order: r.key(), maker: r.key(), returned: r.u64() };
  }
  return null;
}

/** The program's events in a transaction's log, in order. Only lines logged by the program itself count. */
export function parseEvents(logs: readonly string[], programId: PublicKey = DEFAULT_PROGRAM_ID): UnderparEvent[] {
  const id = programId.toBase58();
  const stack: string[] = [];
  const events: UnderparEvent[] = [];
  for (const line of logs) {
    const invoke = /^Program (\S+) invoke \[\d+\]$/.exec(line);
    if (invoke) {
      stack.push(invoke[1]!);
    } else if (/^Program \S+ (success|failed)/.test(line)) {
      stack.pop();
    } else if (line.startsWith(DATA_PREFIX) && stack[stack.length - 1] === id) {
      const event = decodeEvent(Buffer.from(line.slice(DATA_PREFIX.length), "base64"));
      if (event) events.push(event);
    }
  }
  return events;
}

export interface RecordedEvent {
  event: UnderparEvent;
  signature: string;
  slot: number;
  /** Unix time of the block, when the node has it. */
  blockTime: number | null;
}

export interface HistoryOptions {
  /** How many of the program's latest transactions to read. 50 when omitted. */
  limit?: number;
  /** Read transactions older than this signature. */
  before?: string;
  programId?: PublicKey;
}

/** Events from the program's most recent transactions, newest first. One request per transaction. */
export async function fetchEvents(connection: Connection, options: HistoryOptions = {}): Promise<RecordedEvent[]> {
  const programId = options.programId ?? DEFAULT_PROGRAM_ID;
  const signatures = await connection.getSignaturesForAddress(programId, {
    limit: options.limit ?? 50,
    before: options.before,
  });
  const recorded: RecordedEvent[] = [];
  for (const { signature, err, slot, blockTime } of signatures) {
    if (err) continue;
    const tx = await connection.getTransaction(signature, { maxSupportedTransactionVersion: 0 });
    const events = parseEvents(tx?.meta?.logMessages ?? [], programId);
    for (const event of events.reverse()) {
      recorded.push({ event, signature, slot, blockTime: blockTime ?? null });
    }
  }
  return recorded;
}
