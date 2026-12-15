import type { CompanyKey } from "@underpar/core/types";

export type DeskCluster = "mainnet-beta" | "devnet" | "localnet";

/** A mint's terms in a shape JSON can carry; amounts that need 64 bits are decimal strings. */
export interface MintWire {
  address: string;
  tokenProgram: string;
  symbol: string;
  decimals: number;
  multiplier: { mantissa: string; exponent: number };
  multiplierValue: number;
  transferFee: { basisPoints: number; maximumFee: string } | null;
  paused: boolean;
  /** set when the program refuses the mint */
  refusal: string | null;
}

export interface OrderWire {
  address: string;
  maker: string;
  side: "ask" | "bid";
  id: string;
  parBps: number;
  /** public shares per locked share-equivalent, whichever way the order faces */
  price: number;
  /** raw units of the give mint still in the vault */
  remainingRaw: string;
  /** the same in locked share-equivalents: on offer for an ask, wanted for a bid */
  shareEq: number;
  /** unix seconds, 0 for none */
  expiresAt: number;
}

export interface DeskPair {
  key: string;
  company: CompanyKey | null;
  name: string;
  lockedLabel: string;
  ticker: string;
}

export interface Proof {
  order: string;
  place: string;
  fill: string;
  cancel: string;
}

export interface DeskState {
  deployed: boolean;
  cluster: DeskCluster;
  programId: string | null;
  /** throwaway wallets and test funds are offered on this cluster */
  test: boolean;
  pairs: DeskPair[];
  proof: Proof | null;
  /** the server holds a devnet key and will send test SOL and mint the mock pair on request */
  faucet: boolean;
}

/** Lamports a maker locks while an order is open and gets back when it closes. */
export interface RentWire {
  order: number;
  lockedVault: number;
  shareVault: number;
}

export interface BookWire {
  pair: DeskPair;
  locked: MintWire;
  share: MintWire;
  asks: OrderWire[];
  bids: OrderWire[];
  /** unix seconds of the chain clock the terms were read at; null when the terms come from the ledger reading */
  chainTime: number | null;
  /** null when the node could not be asked */
  rent: RentWire | null;
}
