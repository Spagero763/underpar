import { liveWallet, WINDOW } from "@/server/data";
import { fail, failFrom, ok } from "@/server/respond";
import { isAddress } from "@/lib/address";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ address: string }> }) {
  const { address } = await ctx.params;
  if (!isAddress(address)) return fail(400, "not a Solana address");
  try {
    return ok(await liveWallet(address), WINDOW.wallet);
  } catch (e) {
    return failFrom(e);
  }
}
