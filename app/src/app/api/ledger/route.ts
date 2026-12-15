import { liveLedger, WINDOW } from "@/server/data";
import { failFrom, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return ok(await liveLedger(), WINDOW.ladders);
  } catch (e) {
    return failFrom(e);
  }
}
