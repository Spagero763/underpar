import type { CompanyKey, Source } from "@underpar/core/types";

export type PayWith = "usdc" | "share";

export interface SwapRequest {
  company: CompanyKey;
  payWith: PayWith;
  /** decimal string in units of the token paid with */
  amount: string;
  /** when present, the reply carries a transaction for this wallet to sign */
  user?: string;
}

export interface SwapReply {
  payWith: PayWith;
  paySymbol: string;
  pay: number;
  /** locked share-equivalents Jupiter quotes for it, every fee netted */
  shareEq: number;
  /** the least the swap may deliver before it fails, at the slippage below */
  minShareEq: number;
  slippageBps: number;
  /** public shares per share-equivalent; null when paying with dollars */
  ratioOfPar: number | null;
  usdPerShareEq: number | null;
  priceImpactPct: number;
  route: string[];
  /** base64 of an unsigned versioned transaction, or null for a quote alone */
  transaction: string | null;
  lastValidBlockHeight: number | null;
  source: Source;
}
