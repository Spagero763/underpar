import type { NextRequest } from "next/server";
import { isCompany, liveRefusal, WINDOW } from "@/server/data";
import { fail, failFrom, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const company = req.nextUrl.searchParams.get("company");
  if (!isCompany(company)) return fail(400, "company must be anthropic or spacex");
  try {
    return ok(await liveRefusal(company), WINDOW.refusal);
  } catch (e) {
    return failFrom(e);
  }
}
