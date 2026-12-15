import type { Source } from "@underpar/core/types";

const CREDIT: Record<string, string> = {
  coingecko: "Data by CoinGecko API",
  geckoterminal: "On-chain data by GeckoTerminal",
  jupiter: "Quote from the Jupiter API",
  "solana-rpc": "Read from a Solana RPC node",
  hyperliquid: "Hyperliquid public API",
  issuer: "The issuer's own page",
  press: "Press report",
  underpar: "Computed by Underpar from the sources listed",
};

export function creditFor(source: Pick<Source, "attribution">): string {
  return CREDIT[source.attribution ?? "underpar"] ?? CREDIT.underpar!;
}

/** The request body as text. A body that was spread into an object of characters by mistake is joined back. */
export function bodyText(source: Pick<Source, "body">): string | null {
  const body: unknown = source.body;
  if (typeof body === "string") return body;
  if (body && typeof body === "object") {
    const parts = Object.values(body as Record<string, unknown>);
    return parts.every((p) => typeof p === "string" && p.length === 1) ? parts.join("") : JSON.stringify(body);
  }
  return null;
}

export function curlFor(source: Source): string {
  if (source.method === "POST") {
    return `curl -X POST '${source.url}' -H 'content-type: application/json' -d '${bodyText(source) ?? "{}"}'`;
  }
  return `curl '${source.url}'`;
}

/** credit lines a block must print, CoinGecko and GeckoTerminal first */
export function creditsIn(sources: Source[]): string[] {
  const seen = new Set<string>();
  for (const s of sources) {
    if (s.attribution === "coingecko" || s.attribution === "geckoterminal") seen.add(creditFor(s));
  }
  return [...seen].sort();
}

export function uniqueSources(sources: Source[]): Source[] {
  const seen = new Set<string>();
  const out: Source[] = [];
  for (const s of sources) {
    const key = `${s.method ?? "GET"} ${s.url} ${bodyText(s) ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}
