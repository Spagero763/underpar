import { fetchJson, type Fetched } from '../http';

const JUP = 'https://lite-api.jup.ag';
export const QUOTE_TTL_MS = 45 * 1000;

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export interface JupiterRouteStep {
  swapInfo: {
    ammKey: string;
    label: string;
    inputMint: string;
    outputMint: string;
    inAmount: string;
    outAmount: string;
  };
  percent: number | null;
}

export interface JupiterQuote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  priceImpactPct: string;
  routePlan: JupiterRouteStep[];
  contextSlot?: number;
  swapUsdValue?: string;
}

export interface QuoteQuery {
  inputMint: string;
  outputMint: string;
  amountRaw: bigint | string;
  slippageBps?: number;
  /** restrict the route to one hop through a single pool */
  directOnly?: boolean;
  swapMode?: 'ExactIn' | 'ExactOut';
}

export function quote(q: QuoteQuery): Promise<Fetched<JupiterQuote>> {
  const p = new URLSearchParams({
    inputMint: q.inputMint,
    outputMint: q.outputMint,
    amount: String(q.amountRaw),
    slippageBps: String(q.slippageBps ?? 50),
  });
  if (q.directOnly) p.set('onlyDirectRoutes', 'true');
  if (q.swapMode) p.set('swapMode', q.swapMode);
  return fetchJson<JupiterQuote>(`${JUP}/swap/v1/quote?${p.toString()}`, {
    label: 'Jupiter quote',
    attribution: 'jupiter',
    ttlMs: QUOTE_TTL_MS,
  });
}

/** Burn-style address with no private key: the order is only built, never signed or sent. */
export const THROWAWAY_MAKER = '1nc1nerator11111111111111111111111111111111';

export interface TriggerOrderRequest {
  inputMint: string;
  outputMint: string;
  maker: string;
  payer: string;
  params: { makingAmount: string; takingAmount: string };
  computeUnitPrice: 'auto';
}

export interface TriggerOrderResponse {
  error?: string;
  code?: number;
  cause?: string;
  order?: string;
  transaction?: string;
  requestId?: string;
}

export function buildTriggerOrder(
  inputMint: string,
  outputMint: string,
  makingAmountRaw: string,
  takingAmountRaw: string,
  maker = THROWAWAY_MAKER,
): Promise<Fetched<TriggerOrderResponse>> {
  const body: TriggerOrderRequest = {
    inputMint,
    outputMint,
    maker,
    payer: maker,
    params: { makingAmount: makingAmountRaw, takingAmount: takingAmountRaw },
    computeUnitPrice: 'auto',
  };
  return fetchJson<TriggerOrderResponse>(`${JUP}/trigger/v1/createOrder`, {
    label: 'Jupiter trigger createOrder (build only)',
    attribution: 'jupiter',
    method: 'POST',
    body,
    ttlMs: 10 * 60 * 1000,
    acceptStatus: [400, 422, 500],
  });
}
