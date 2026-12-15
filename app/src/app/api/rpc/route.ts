import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { deployment, rpcFor } from "@/server/chain";
import { fail } from "@/server/respond";
import type { DeskCluster } from "@/lib/desk-types";

export const dynamic = "force-dynamic";

// The browser never sees the RPC address, so a keyed endpoint stays on the server.
// Only what a wallet flow needs gets through.
const READ = new Set([
  "getLatestBlockhash",
  "getSignatureStatuses",
  "getBalance",
  "getAccountInfo",
  "getMultipleAccounts",
  "getTokenAccountBalance",
  "getTransaction",
  "getEpochInfo",
  "getSlot",
  "simulateTransaction",
]);
const WRITE = new Set(["sendTransaction"]);
const TEST_ONLY = new Set(["requestAirdrop"]);
const MAX_BODY = 24_000;

function clusterOf(v: string | null): DeskCluster | null {
  return v === "mainnet-beta" || v === "devnet" || v === "localnet" ? v : null;
}

export async function POST(req: NextRequest) {
  const cluster = clusterOf(req.nextUrl.searchParams.get("cluster"));
  if (!cluster) return fail(400, "cluster must be mainnet-beta, devnet or localnet");
  if (process.env.UNDERPAR_OFFLINE === "1") return fail(503, "live calls are switched off");
  const desk = deployment();
  if (cluster === "localnet" && desk.cluster !== "localnet") return fail(403, "no local chain is configured");

  const text = await req.text();
  if (text.length > MAX_BODY) return fail(413, "request too large");
  let call: { jsonrpc?: string; id?: unknown; method?: unknown; params?: unknown };
  try {
    call = JSON.parse(text);
  } catch {
    return fail(400, "not JSON");
  }
  if (Array.isArray(call) || typeof call.method !== "string") return fail(400, "one JSON-RPC call per request");
  const allowed = READ.has(call.method) || WRITE.has(call.method) || (TEST_ONLY.has(call.method) && cluster !== "mainnet-beta");
  if (!allowed) return fail(403, `method ${call.method} is not passed on`);

  try {
    const res = await fetch(rpcFor(cluster), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: call.id ?? 1, method: call.method, params: call.params ?? [] }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 429) return fail(429, "rate limited");
    const body = await res.text();
    return new NextResponse(body, {
      status: res.ok ? 200 : 502,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  } catch {
    return fail(502, "the RPC node could not be reached");
  }
}
