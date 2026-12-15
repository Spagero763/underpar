"use client";

import type { ReactNode } from "react";
import { MotionConfig } from "framer-motion";
import type { Ledger, Live } from "@underpar/core/types";
import { LedgerProvider } from "@/components/LedgerProvider";
import { WalletProvider } from "@/lib/wallet";

export function Providers({ ledger, children }: { ledger: Live<Ledger>; children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <LedgerProvider initial={ledger}>
        <WalletProvider>{children}</WalletProvider>
      </LedgerProvider>
    </MotionConfig>
  );
}
