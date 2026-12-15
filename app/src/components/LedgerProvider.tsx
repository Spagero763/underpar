"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Ledger, Live } from "@underpar/core/types";
import { useLive, type LiveResult } from "@/lib/useLive";

const Ctx = createContext<LiveResult<Ledger> | null>(null);

export function LedgerProvider({ initial, children }: { initial: Live<Ledger>; children: ReactNode }) {
  const live = useLive<Ledger>("/api/ledger", initial, 45_000);
  return <Ctx.Provider value={live}>{children}</Ctx.Provider>;
}

export function useLedger(): LiveResult<Ledger> {
  const v = useContext(Ctx);
  if (!v) throw new Error("useLedger outside LedgerProvider");
  return v;
}
