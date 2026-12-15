import type { NextRequest } from "next/server";
import { deployment, liveBook } from "@/server/chain";
import { fail, failFrom, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (process.env.UNDERPAR_OFFLINE === "1" && deployment().deployed) return fail(503, "live calls are switched off");
  const book = liveBook(req.nextUrl.searchParams.get("pair"));
  if (!book) return fail(404, "no such pair");
  try {
    return ok(await book, 4);
  } catch (e) {
    return failFrom(e);
  }
}
