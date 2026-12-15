import "server-only";
import { NextResponse } from "next/server";

/** Shared cache window for a route: the CDN holds it for `seconds`, then serves stale while it refetches. */
export function ok<T>(body: T, seconds: number) {
  return NextResponse.json(body, {
    headers: { "cache-control": `public, s-maxage=${seconds}, stale-while-revalidate=${seconds * 3}` },
  });
}

export function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

export function failFrom(e: unknown) {
  const text = e instanceof Error ? e.message : "request failed";
  return /429|rate/i.test(text) ? fail(429, "rate limited") : fail(502, "upstream read failed");
}
