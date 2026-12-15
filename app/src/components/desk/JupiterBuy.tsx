"use client";

import { useEffect, useId, useState } from "react";
import type { CompanyKey } from "@underpar/core/types";
import { useLedger } from "@/components/LedgerProvider";
import { Addr } from "@/components/ui/Addr";
import { Fig } from "@/components/ui/Fig";
import { Leader } from "@/components/ui/Leader";
import { Segmented } from "@/components/ui/Segmented";
import { submitBuilt, TxError, type Stage } from "@/lib/desk";
import { fmtNum, fmtPct, fmtRatio, fmtUsd } from "@/lib/format";
import type { PayWith, SwapReply, SwapRequest } from "@/lib/swap-types";
import { useWallet } from "@/lib/wallet";
import ui from "@/components/ui/ui.module.css";
import styles from "./Desk.module.css";

type Quote = { state: "idle" | "loading" } | { state: "ok"; reply: SwapReply } | { state: "error"; message: string };

async function ask(body: SwapRequest, signal?: AbortSignal): Promise<SwapReply> {
  const res = await fetch("/api/swap", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  const json = (await res.json()) as SwapReply & { error?: string };
  if (!res.ok) {
    throw new Error(res.status === 429 ? "Jupiter is rate limiting. Try again in a minute." : res.status === 409 ? "The issuer has paused this mint." : (json.error ?? "No quote came back."));
  }
  return json;
}

const STAGE: Record<Stage, string> = {
  building: "Asking Jupiter for the transaction",
  signing: "Waiting for the wallet to sign",
  sending: "Sending",
  confirming: "Sent. Waiting for the chain to confirm",
};

export function JupiterBuy() {
  const ledger = useLedger();
  const wallet = useWallet();
  const ids = useId();
  const rows = ledger.value.data.rows;
  const [company, setCompany] = useState<CompanyKey>(rows[0]?.company ?? "anthropic");
  const [payWith, setPayWith] = useState<PayWith>("usdc");
  const [amount, setAmount] = useState("100");
  const [quote, setQuote] = useState<Quote>({ state: "idle" });
  const [tx, setTx] = useState<{ stage: Stage | "done" | "failed"; signature: string | null; message: string | null } | null>(null);
  const row = rows.find((r) => r.company === company) ?? rows[0]!;
  const valid = /^\d+(\.\d+)?$/.test(amount.trim()) && Number(amount) > 0;

  useEffect(() => {
    if (!valid) return;
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      setQuote({ state: "loading" });
      ask({ company, payWith, amount: amount.trim() }, ctrl.signal)
        .then((reply) => setQuote({ state: "ok", reply }))
        .catch((e) => {
          if (!ctrl.signal.aborted) setQuote({ state: "error", message: e instanceof Error ? e.message : "No quote came back." });
        });
    }, 450);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [company, payWith, amount, valid]);

  const account = wallet.account;
  const real = account?.kind === "standard";
  const busy = tx !== null && tx.stage !== "done" && tx.stage !== "failed";
  const reply = quote.state === "ok" && valid ? quote.reply : null;

  const buy = async () => {
    if (!account || !real || !valid) return;
    setTx({ stage: "building", signature: null, message: null });
    try {
      const built = await ask({ company, payWith, amount: amount.trim(), user: account.address });
      if (!built.transaction) throw new TxError("Jupiter did not return a transaction.");
      setQuote({ state: "ok", reply: built });
      const signature = await submitBuilt(built.transaction, {
        cluster: "mainnet-beta",
        sign: wallet.sign,
        onStage: (stage) => setTx({ stage, signature: null, message: null }),
      });
      setTx({ stage: "done", signature, message: null });
    } catch (e) {
      setTx({ stage: "failed", signature: e instanceof TxError ? e.signature : null, message: e instanceof Error ? e.message : "The swap failed." });
    }
  };

  const blocked = !account ? "Connect a wallet to sign the swap. The quote needs none." : !real ? "A throwaway wallet holds nothing on mainnet. Connect your own to buy." : null;

  return (
    <form
      className={`${ui.sheet} ${styles.buy}`}
      onSubmit={(e) => {
        e.preventDefault();
        void buy();
      }}
    >
      <div className={styles.buyTop}>
        <Segmented label="Token to buy" size="sm" value={company} onChange={setCompany} options={rows.map((r) => ({ value: r.company, label: r.pair.companyName }))} />
        <Segmented
          label="Pay with"
          size="sm"
          value={payWith}
          onChange={setPayWith}
          options={[
            { value: "usdc", label: "Pay in USDC" },
            { value: "share", label: `Pay in ${row.pair.ticker}` },
          ]}
        />
      </div>
      <div className={ui.field}>
        <label htmlFor={`${ids}-amt`}>Amount to spend, in {payWith === "usdc" ? "USDC" : row.pair.ticker}</label>
        <input
          id={`${ids}-amt`}
          className={`${ui.input} mono`}
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-invalid={!valid}
        />
      </div>

      <dl className={`${styles.readout} ${quote.state === "loading" ? styles.stale : ""}`}>
        <Leader label={`You get, in ${row.pair.locked.name} share-equivalents`} strong>
          {reply ? (
            <Fig source={reply.source}>
              <span className="mono">{fmtNum(reply.shareEq, 4)}</span>
            </Fig>
          ) : (
            <span className={ui.skeleton}>0.0000</span>
          )}
        </Leader>
        <Leader label={reply ? `At least, with ${fmtPct(reply.slippageBps / 100, 1)} slippage allowed` : "At least"}>
          {reply ? <span className="mono">{fmtNum(reply.minShareEq, 4)}</span> : <span className={ui.skeleton}>0.0000</span>}
        </Leader>
        <Leader label={payWith === "share" ? "Price, as a fraction of par" : "Price per share-equivalent"}>
          {reply ? (
            <span className="mono">{reply.ratioOfPar !== null ? fmtRatio(reply.ratioOfPar) : reply.usdPerShareEq !== null ? fmtUsd(reply.usdPerShareEq, 2) : "not known"}</span>
          ) : (
            <span className={ui.skeleton}>0.000</span>
          )}
        </Leader>
        <Leader label="Route">{reply ? <span>{reply.route.join(", ")}</span> : <span className={ui.skeleton}>pool name</span>}</Leader>
      </dl>

      <p className={styles.ticketMsg} role="status">
        {!valid
          ? "Enter an amount greater than zero."
          : quote.state === "error"
            ? quote.message
            : tx && tx.stage !== "done" && tx.stage !== "failed"
              ? `${STAGE[tx.stage]}.`
              : tx?.stage === "failed"
                ? (tx.message ?? "The swap failed.")
                : tx?.stage === "done"
                  ? "Confirmed."
                  : (blocked ?? "A real swap on mainnet, with your own funds. Every fee is already in the figure above.")}{" "}
        {tx?.signature ? <Addr kind="tx" value={tx.signature} label="Transaction" /> : null}
      </p>
      <button type="submit" className={`${ui.btn} ${ui.btnPrimary} ${styles.submit}`} disabled={busy || blocked !== null || !reply}>
        {busy ? "Working" : "Buy through Jupiter"}
      </button>
    </form>
  );
}
