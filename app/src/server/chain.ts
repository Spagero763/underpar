import "server-only";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  DEFAULT_RPC,
  listBook,
  multiplierFromNumber,
  pricePerShare,
  quoteFill,
  rawAmount,
  readMints,
  resolveConfig,
  transferFee,
  uiAmount,
  U64_MAX,
  type MintState,
  type Order,
  type Terms,
} from "@underpar/sdk";
import devnetFile from "@underpar/sdk/deployments/devnet.json";
import { PAIRS } from "@underpar/core/registry";
import type { CompanyKey, LedgerRow, Live, MintTerms, Source } from "@underpar/core/types";
import type { BookWire, DeskCluster, DeskPair, DeskState, MintWire, OrderWire, Proof, RentWire } from "@/lib/desk-types";
import { cached, liveLedger, snapshotLedger } from "./data";

interface DevnetFile {
  deployed: boolean;
  rpcUrl: string;
  programId: string | null;
  lockedMint: string | null;
  publicMint: string | null;
  proof?: Proof | null;
}

const devnet = devnetFile as DevnetFile;
const env = (name: string) => process.env[`NEXT_PUBLIC_${name}`] ?? process.env[name];

interface Resolved extends DeskState {
  mints: Record<string, { locked: string; share: string }>;
  rpcUrl: string;
  /** an RPC anyone can call, for the "call behind this" line; never the private one */
  publicRpc: string;
}

const REAL_PAIRS: DeskPair[] = (Object.keys(PAIRS) as CompanyKey[]).map((company) => ({
  key: company,
  company,
  name: PAIRS[company].companyName,
  lockedLabel: PAIRS[company].locked.name,
  ticker: PAIRS[company].ticker,
}));
const REAL_MINTS = Object.fromEntries(
  (Object.keys(PAIRS) as CompanyKey[]).map((c) => [c, { locked: PAIRS[c].locked.mint, share: PAIRS[c].publicShare.mint }]),
);

const NOT_DEPLOYED: Resolved = {
  deployed: false,
  cluster: "mainnet-beta",
  programId: null,
  test: false,
  pairs: REAL_PAIRS,
  proof: null,
  faucet: false,
  mints: REAL_MINTS,
  rpcUrl: process.env.SOLANA_RPC_URL ?? DEFAULT_RPC["mainnet-beta"],
  publicRpc: DEFAULT_RPC["mainnet-beta"],
};

/**
 * Where the program lives, if anywhere. An explicit cluster in the environment wins; with none set,
 * the devnet address file decides. Mainnet needs an explicit program id because none is deployed by default.
 */
export function deployment(): Resolved {
  const cluster = env("UNDERPAR_CLUSTER");
  if (cluster === "mainnet-beta" || cluster === "localnet") {
    if (cluster === "mainnet-beta" && !env("UNDERPAR_PROGRAM_ID")) return NOT_DEPLOYED;
    const cfg = resolveConfig({ cluster });
    return {
      deployed: true,
      cluster,
      programId: cfg.programId.toBase58(),
      test: cluster === "localnet",
      pairs: REAL_PAIRS,
      proof: null,
      faucet: false,
      mints: REAL_MINTS,
      rpcUrl: cluster === "mainnet-beta" ? (process.env.SOLANA_RPC_URL ?? cfg.rpcUrl) : cfg.rpcUrl,
      // a local node's address is nobody's secret, and it is the only place the call can be repeated
      publicRpc: cluster === "localnet" ? cfg.rpcUrl : DEFAULT_RPC[cluster],
    };
  }
  if (devnet.deployed && devnet.programId && devnet.lockedMint && devnet.publicMint) {
    return {
      deployed: true,
      cluster: "devnet",
      programId: env("UNDERPAR_PROGRAM_ID") ?? devnet.programId,
      test: true,
      pairs: [{ key: "mock", company: null, name: "Mock pair", lockedLabel: "Mock locked share", ticker: "MSHARE" }],
      proof: devnet.proof ?? null,
      faucet: Boolean(process.env.UNDERPAR_DEVNET_FAUCET_KEY),
      mints: { mock: { locked: devnet.lockedMint, share: devnet.publicMint } },
      rpcUrl: process.env.SOLANA_DEVNET_RPC_URL ?? devnet.rpcUrl,
      publicRpc: DEFAULT_RPC.devnet,
    };
  }
  return NOT_DEPLOYED;
}

export function deskState(): DeskState {
  const { deployed, cluster, programId, test, pairs, proof, faucet } = deployment();
  return { deployed, cluster, programId, test, pairs, proof, faucet };
}

export function rpcFor(cluster: DeskCluster): string {
  const d = deployment();
  if (d.deployed && d.cluster === cluster) return d.rpcUrl;
  if (cluster === "mainnet-beta") return process.env.SOLANA_RPC_URL ?? DEFAULT_RPC["mainnet-beta"];
  if (cluster === "devnet") return process.env.SOLANA_DEVNET_RPC_URL ?? DEFAULT_RPC.devnet;
  return DEFAULT_RPC.localnet;
}

function wireFromState(m: MintState, symbol: string): MintWire {
  return {
    address: m.address.toBase58(),
    tokenProgram: m.tokenProgram.toBase58(),
    symbol,
    decimals: m.decimals,
    multiplier: { mantissa: m.multiplier.mantissa.toString(), exponent: m.multiplier.exponent },
    multiplierValue: m.multiplierValue,
    transferFee: m.transferFee ? { basisPoints: m.transferFee.basisPoints, maximumFee: m.transferFee.maximumFee.toString() } : null,
    paused: m.paused,
    refusal: m.refusal,
  };
}

const TOKEN_PROGRAM: Record<MintTerms["program"], string> = {
  "token-2022": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  token: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
};

function wireFromTerms(m: MintTerms, symbol: string): MintWire {
  const multiplier = multiplierFromNumber(m.multiplierNow);
  const tier = m.newerFee && m.epoch >= m.newerFee.epoch ? m.newerFee : m.olderFee;
  return {
    address: m.mint,
    tokenProgram: TOKEN_PROGRAM[m.program],
    symbol,
    decimals: m.decimals,
    multiplier: multiplier ? { mantissa: multiplier.mantissa.toString(), exponent: multiplier.exponent } : { mantissa: "1", exponent: 0 },
    multiplierValue: m.multiplierNow,
    transferFee: m.transferFeeBpsNow > 0 ? { basisPoints: m.transferFeeBpsNow, maximumFee: tier?.maximumFeeRaw ?? U64_MAX.toString() } : null,
    paused: m.paused,
    refusal: multiplier ? (m.transferHookProgram ? "TransferHookSet" : null) : "BadMultiplier",
  };
}

export function termsOf(w: MintWire): Terms {
  return {
    decimals: w.decimals,
    multiplier: { mantissa: BigInt(w.multiplier.mantissa), exponent: w.multiplier.exponent },
    transferFee: w.transferFee ? { basisPoints: w.transferFee.basisPoints, maximumFee: BigInt(w.transferFee.maximumFee) } : null,
  };
}

function wireOrder(o: Order, side: "ask" | "bid", locked: MintState, share: MintState): OrderWire {
  const price = pricePerShare(o, locked.address);
  const given = uiAmount(o.giveRemaining, side === "ask" ? locked : share);
  return {
    address: o.address.toBase58(),
    maker: o.maker.toBase58(),
    side,
    id: o.id.toString(),
    parBps: o.parBps,
    price,
    remainingRaw: o.giveRemaining.toString(),
    shareEq: side === "ask" ? given : price > 0 ? given / price : 0,
    expiresAt: Number(o.expiresAt),
  };
}

async function ledgerRow(company: CompanyKey): Promise<LedgerRow> {
  const ledger = await liveLedger().catch(() => snapshotLedger());
  return ledger.data.rows.find((r) => r.company === company)!;
}

// Sizes of the accounts an order opens, from the program: the order itself, and a vault for either mint.
const ORDER_BYTES = 134;
const LOCKED_VAULT_BYTES = 187;
const SHARE_VAULT_BYTES = 175;

function rentOn(d: Resolved): Promise<RentWire | null> {
  if (process.env.UNDERPAR_OFFLINE === "1") return Promise.resolve(null);
  return cached(`rent:${d.cluster}`, 3600, async () => {
    const connection = new Connection(d.rpcUrl, { commitment: "confirmed", disableRetryOnRateLimit: true });
    const [order, lockedVault, shareVault] = await Promise.all(
      [ORDER_BYTES, LOCKED_VAULT_BYTES, SHARE_VAULT_BYTES].map((bytes) => connection.getMinimumBalanceForRentExemption(bytes)),
    );
    return { order: order!, lockedVault: lockedVault!, shareVault: shareVault! };
  }).catch(() => null);
}

async function readBook(d: Resolved, pair: DeskPair): Promise<Live<BookWire>> {
  const now = new Date().toISOString();
  if (!d.deployed || !d.programId) {
    const row = await ledgerRow(pair.company ?? "anthropic");
    return {
      data: {
        pair,
        locked: wireFromTerms(row.locked, row.pair.locked.symbol),
        share: wireFromTerms(row.publicShare, row.pair.ticker),
        asks: [],
        bids: [],
        chainTime: null,
        rent: await rentOn(d),
      },
      origin: "snapshot",
      asOf: row.locked.readAt,
      sources: [...row.locked.sources, ...row.publicShare.sources],
      warnings: ["The program has no public address yet, so there are no orders to read."],
    };
  }
  const connection = new Connection(d.rpcUrl, { commitment: "confirmed", disableRetryOnRateLimit: true });
  const programId = new PublicKey(d.programId);
  const m = d.mints[pair.key]!;
  const lockedKey = new PublicKey(m.locked);
  const shareKey = new PublicKey(m.share);
  const [mints, book] = await Promise.all([readMints(connection, [lockedKey, shareKey]), listBook(connection, lockedKey, shareKey, programId)]);
  const [locked, share] = mints as [MintState, MintState];
  const source: Source = {
    label: `Order accounts of program ${d.programId}`,
    url: d.publicRpc,
    fetchedAt: now,
    attribution: "solana-rpc",
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getProgramAccounts",
      params: [d.programId, { encoding: "base64", filters: [{ dataSize: 134 }] }],
    }),
  };
  const symbol = pair.company ? PAIRS[pair.company].locked.symbol : "MLOCK";
  return {
    data: {
      pair,
      locked: wireFromState(locked, symbol),
      share: wireFromState(share, pair.ticker),
      asks: book.asks.map((o) => wireOrder(o, "ask", locked, share)),
      bids: book.bids.map((o) => wireOrder(o, "bid", locked, share)),
      chainTime: Number(locked.asOf.unixTimestamp),
      rent: await rentOn(d),
    },
    origin: "live",
    asOf: now,
    sources: [source],
    warnings: [],
  };
}

export function liveBook(pairKey: string | null): Promise<Live<BookWire>> | null {
  const d = deployment();
  const pair = d.pairs.find((p) => p.key === pairKey) ?? d.pairs[0];
  if (!pair) return null;
  return cached(`book:${d.cluster}:${pair.key}`, 2, () => readBook(d, pair));
}

export interface MechanismExample {
  ticker: string;
  tokenName: string;
  price: number;
  /** where the price comes from, in words */
  priceWhy: string;
  poolPrice: number;
  feePct: number;
  multiplier: number;
  placed: number;
  escrowed: number;
  filled: number;
  takerPays: number;
  takerReceives: number;
  makerReceives: number;
  left: number;
  /** what reaches the maker if the rest is cancelled: the transfer fee is charged on the way back too */
  returned: number;
  poolWouldPay: number;
}

/**
 * A worked order in the program's own arithmetic: ten share-equivalents offered at the issuer's
 * mark, four of them taken. Every figure comes from the mint terms in the ledger reading.
 */
export function mechanismExample(row: LedgerRow): MechanismExample | null {
  const lockedWire = wireFromTerms(row.locked, row.pair.locked.symbol);
  const shareWire = wireFromTerms(row.publicShare, row.pair.ticker);
  const locked = termsOf(lockedWire);
  const share = termsOf(shareWire);
  const mark = row.issuer?.markDiscountNowPct ?? null;
  const parBps = mark === null ? 9_000 : Math.round((1 - mark / 100) * 10_000);
  const give = rawAmount("10", locked);
  if (give === null) return null;
  const escrowed = give - transferFee(give, locked.transferFee);
  const piece = rawAmount("4", locked);
  if (piece === null) return null;
  const quote = quoteFill(parBps, piece, locked, share);
  if (!quote) return null;
  return {
    ticker: row.pair.ticker,
    tokenName: row.pair.locked.name,
    price: parBps / 10_000,
    priceWhy: mark === null ? "a price the maker picks" : `the issuer's own mark today, ${mark.toFixed(1)}% under par`,
    poolPrice: row.gapNow.ratioOfPar,
    feePct: (locked.transferFee?.basisPoints ?? 0) / 100,
    multiplier: lockedWire.multiplierValue,
    placed: uiAmount(give, locked),
    escrowed: uiAmount(escrowed, locked),
    filled: uiAmount(piece, locked),
    takerPays: uiAmount(quote.pay, share),
    takerReceives: uiAmount(quote.takerReceives, locked),
    makerReceives: uiAmount(quote.due, share),
    left: uiAmount(escrowed - piece, locked),
    returned: uiAmount(escrowed - piece - transferFee(escrowed - piece, locked.transferFee), locked),
    poolWouldPay: uiAmount(piece, locked) * row.gapNow.ratioOfPar,
  };
}
