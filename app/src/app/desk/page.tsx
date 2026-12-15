import type { Metadata } from "next";
import { Desk } from "@/components/desk/Desk";
import { deskState } from "@/server/chain";
import { snapshotRefusal } from "@/server/data";

export const metadata: Metadata = {
  title: "Order desk",
  description: "Place, fill and cancel orders priced as a fraction of par, and read the live book. Reading needs no wallet.",
};

// The cluster, the program address and the faucet come from the environment of the running server, not of the build.
export const dynamic = "force-dynamic";

export default function DeskPage() {
  return <Desk desk={deskState()} refusal={snapshotRefusal()} />;
}
