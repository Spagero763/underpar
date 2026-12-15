import { liveWrappers, WINDOW } from "@/server/data";
import { failFrom, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return ok(await liveWrappers(), WINDOW.ledgerBase);
  } catch (e) {
    return failFrom(e);
  }
}
