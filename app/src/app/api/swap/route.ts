import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { cached, isCompany, liveLedger, snapshotLedger } from "@/server/data";
import { fail } from "@/server/respond";
import { isAddress } from "@/lib/address";
import type { SwapReply, SwapRequest } from "@/lib/swap-types";

export const dynamic = "force-dynamic";

const JUPITER = "https://lite-api.jup.ag/swap/v1";
const USDC = { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 };
const SLIPPAGE_BPS = 50;

interface JupiterQuote {
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  priceImpactPct: string;
  routePlan: { swapInfo: { label?: string } }[];
  error?: string;
}

function toRaw(amount: string, decimals: number, multiplier: number): bigint | null {
  if (!/^\d+(\.\d+)?$/.test(amount.trim())) return null;
  const units = Number(amount) / multiplier;
  if (!Number.isFinite(units) || units <= 0) return null;
  return BigInt(Math.floor(units * 10 ** decimals));
}

export async function POST(req: NextRequest) {
  let body: SwapRequest;
  try {
    body = (await req.json()) as SwapRequest;
  } catch {
    return fail(400, "not JSON");
  }
  if (!isCompany(body.company)) return fail(400, "company must be anthropic or spacex");
  if (body.payWith !== "usdc" && body.payWith !== "share") return fail(400, "payWith must be usdc or share");
  if (body.user !== undefined && !isAddress(body.user)) return fail(400, "not a Solana address");
  if (process.env.UNDERPAR_OFFLINE === "1") return fail(503, "Live calls are switched off on this server, so no quote was asked for.");

  const ledger = await liveLedger().catch(() => snapshotLedger());
  const row = ledger.data.rows.find((r) => r.company === body.company)!;
  if (row.locked.paused) return fail(409, "the issuer has paused this mint");

  const pay =
    body.payWith === "usdc"
      ? { mint: USDC.mint, decimals: USDC.decimals, multiplier: 1, symbol: "USDC" }
      : { mint: row.publicShare.mint, decimals: row.publicShare.decimals, multiplier: row.publicShare.multiplierNow, symbol: row.pair.ticker };
  const inRaw = toRaw(String(body.amount ?? ""), pay.decimals, pay.multiplier);
  if (inRaw === null) return fail(400, "amount must be a positive number");

  const url = `${JUPITER}/quote?inputMint=${pay.mint}&outputMint=${row.locked.mint}&amount=${inRaw}&slippageBps=${SLIPPAGE_BPS}&restrictIntermediateTokens=true`;
  try {
    const quote = await cached(`swap:${url}`, 8, async () => {
      const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (res.status === 429) throw new Error("rate limited");
      const json = (await res.json()) as JupiterQuote;
      if (!res.ok || json.error) throw new Error(json.error ?? `Jupiter answered ${res.status}`);
      return { json, at: new Date().toISOString() };
    });

    const scale = (raw: string) => (Number(raw) / 10 ** row.locked.decimals) * row.locked.multiplierNow;
    const paid = (Number(quote.json.inAmount) / 10 ** pay.decimals) * pay.multiplier;
    const shareEq = scale(quote.json.outAmount);
    const reply: SwapReply = {
      payWith: body.payWith,
      paySymbol: pay.symbol,
      pay: paid,
      shareEq,
      minShareEq: scale(quote.json.otherAmountThreshold),
      slippageBps: SLIPPAGE_BPS,
      ratioOfPar: body.payWith === "share" && shareEq > 0 ? paid / shareEq : null,
      usdPerShareEq: body.payWith === "usdc" && shareEq > 0 ? paid / shareEq : null,
      priceImpactPct: Number(quote.json.priceImpactPct) * 100,
      route: quote.json.routePlan.map((r) => r.swapInfo.label ?? "unnamed pool"),
      transaction: null,
      lastValidBlockHeight: null,
      source: { label: "Jupiter quote", url, fetchedAt: quote.at, attribution: "jupiter" },
    };

    if (body.user) {
      const res = await fetch(`${JUPITER}/swap`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          quoteResponse: quote.json,
          userPublicKey: body.user,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      const built = (await res.json()) as { swapTransaction?: string; lastValidBlockHeight?: number; error?: string };
      if (!res.ok || !built.swapTransaction) {
        return fail(res.status === 429 ? 429 : 502, built.error ?? "Jupiter did not return a transaction");
      }
      reply.transaction = built.swapTransaction;
      reply.lastValidBlockHeight = built.lastValidBlockHeight ?? null;
    }
    return NextResponse.json(reply, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const text = e instanceof Error ? e.message : "quote failed";
    return fail(/rate/i.test(text) ? 429 : 502, text);
  }
}
