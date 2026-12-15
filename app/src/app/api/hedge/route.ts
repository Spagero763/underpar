import { liveHedge, WINDOW } from "@/server/data";
import { failFrom, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return ok(await liveHedge(), WINDOW.hedge);
  } catch (e) {
    return failFrom(e);
  }
}
