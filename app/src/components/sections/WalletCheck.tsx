"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { motion, useInView, useReducedMotion } from "framer-motion";
import type { LedgerRow, Live, WalletCheck as Check, WalletHolding } from "@underpar/core/types";
import { useLedger } from "@/components/LedgerProvider";
import { Addr } from "@/components/ui/Addr";
import { Count } from "@/components/ui/Count";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { SourceLine } from "@/components/ui/SourceLine";
import { isAddress } from "@/lib/address";
import { fmtNum, fmtPct, fmtRatio, fmtUsd } from "@/lib/format";
import { useWallet } from "@/lib/wallet";
import ui from "@/components/ui/ui.module.css";
import styles from "./WalletCheck.module.css";

interface Props {
  /** the address filled in before anyone types: a pool, never a person */
  poolAddress: string;
  poolName: string;
}

/** The deepest sale the ledger has a quote for, used when a holding is too large for any quote of its own. */
function deepestSale(row: LedgerRow | undefined): { ratio: number; usd: number } | null {
  const pts = (row?.ladder ?? []).filter((p) => p.direction === "sell" && p.usdValue !== null).sort((a, b) => (b.usdValue as number) - (a.usdValue as number));
  const top = pts[0];
  return top ? { ratio: top.ratioOfPar, usd: top.usdValue as number } : null;
}

function exitOf(h: WalletHolding, row: LedgerRow | undefined): { usd: number; ratio: number; borrowedFrom: number | null } | null {
  if (h.valueAtExitUsd !== null && h.exitRatioOfPar !== null) return { usd: h.valueAtExitUsd, ratio: h.exitRatioOfPar, borrowedFrom: null };
  const deep = deepestSale(row);
  if (!deep || h.valueAtParUsd === null) return null;
  return { usd: h.valueAtParUsd * deep.ratio, ratio: deep.ratio, borrowedFrom: deep.usd };
}

function Holding({ h, row, scale, index }: { h: WalletHolding; row: LedgerRow | undefined; scale: number; index: number }) {
  const reduced = useReducedMotion();
  const name = row?.pair.locked.name ?? h.company;
  const ticker = row?.pair.ticker ?? "shares";
  const par = h.valueAtParUsd;
  const sale = exitOf(h, row);
  const exit = sale?.usd ?? null;
  const known = par !== null && exit !== null && par > 0;
  const total = known ? (par / scale) * 100 : 0;
  const part = known ? (exit / par) * 100 : 0;
  const ease = [0.22, 0.9, 0.3, 1] as const;

  return (
    <li className={styles.holding}>
      <div className={styles.holdingHead}>
        <h3>
          {name}
          <span className="mono">{fmtNum(h.shareEq, 2)} share-equivalents</span>
        </h3>
        {h.frozen ? <span className={styles.frozen}>The issuer has frozen this account</span> : null}
      </div>

      {known ? (
        <>
          <div
            className={styles.barRow}
            role="img"
            aria-label={`${name}: ${fmtUsd(exit, 0)} if sold now, ${fmtUsd(par, 0)} at par, a difference of ${fmtUsd(par - exit, 0)}.`}
          >
            <motion.div
              className={styles.bar}
              style={{ width: `${total}%` }}
              suppressHydrationWarning
              initial={reduced ? false : { clipPath: "inset(0 100% 0 0)" }}
              whileInView={{ clipPath: "inset(0 0% 0 0)" }}
              viewport={{ once: true, margin: "0px 0px -12% 0px" }}
              transition={reduced ? { duration: 0 } : { duration: 0.9, ease, delay: index * 0.12 }}
            >
              <span className={styles.exit} style={{ width: `${part}%` }} />
              <span className={styles.gap} />
            </motion.div>
          </div>
          <dl className={styles.figures}>
            <div>
              <dt>Sold now</dt>
              <dd className="mono">
                <Count value={exit} kind="usd" dp={0} />
              </dd>
            </div>
            <div className={styles.gapFig}>
              <dt>Under par</dt>
              <dd className="mono">
                <Count value={par - exit} kind="usd" dp={0} />
              </dd>
            </div>
            <div>
              <dt>At par</dt>
              <dd className="mono">
                <Count value={par} kind="usd" dp={0} />
              </dd>
            </div>
          </dl>
          <p className={ui.fine}>
            {sale && sale.borrowedFrom === null ? (
              <>
                A sale of this size gets <span className="mono">{fmtRatio(sale.ratio)}</span> {ticker} per share-equivalent,{" "}
                <span className="mono">{fmtPct((1 - sale.ratio) * 100)}</span> under par.{" "}
              </>
            ) : sale ? (
              <>
                No quote exists for a sale this large. It is valued at the quote for a sale of{" "}
                <span className="mono">{fmtUsd(sale.borrowedFrom ?? 0, 0)}</span>, <span className="mono">{fmtRatio(sale.ratio)}</span> {ticker}{" "}
                per share-equivalent; a sale this size would get less.{" "}
              </>
            ) : null}
            {h.tokenAccounts.map((a) => (
              <Addr key={a} value={a} label="Token account" />
            ))}
          </p>
        </>
      ) : (
        <p className={ui.notice}>
          <span>No quote came back for a sale of this size, so the holding could not be valued.</span>
        </p>
      )}
    </li>
  );
}

export function WalletCheck({ poolAddress, poolName }: Props) {
  const ledger = useLedger();
  const wallet = useWallet();
  const field = useId();
  const root = useRef<HTMLDivElement>(null);
  const seen = useInView(root, { once: true, margin: "200px 0px" });
  const [text, setText] = useState(poolAddress);
  const [result, setResult] = useState<Live<Check> | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "invalid" | "limited" | "failed">("idle");
  const asked = useRef(false);

  const look = async (address: string) => {
    const a = address.trim();
    if (!isAddress(a)) {
      setState("invalid");
      return;
    }
    setState("loading");
    try {
      const res = await fetch(`/api/wallet/${a}`, { cache: "no-store", headers: { accept: "application/json" } });
      if (res.status === 429) return setState("limited");
      if (res.status === 400) return setState("invalid");
      if (!res.ok) return setState("failed");
      setResult((await res.json()) as Live<Check>);
      setState("idle");
    } catch {
      setState("failed");
    }
  };

  // The pool is read when the section comes near the screen, so a visitor who never scrolls here costs no RPC call.
  useEffect(() => {
    if (!seen || asked.current) return;
    asked.current = true;
    const t = window.setTimeout(() => void look(poolAddress), 0);
    return () => window.clearTimeout(t);
  }, [seen, poolAddress]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void look(text);
  };

  const check = result?.data ?? null;
  const rows = ledger.value.data.rows;
  const rowOf = (h: WalletHolding) => rows.find((r) => r.company === h.company);
  const valued = (check?.holdings ?? []).map((h) => ({ h, sale: exitOf(h, rowOf(h)) }));
  const scale = Math.max(1, ...valued.map((v) => v.h.valueAtParUsd ?? 0));
  const isPool = (check?.address ?? text.trim()) === poolAddress;
  const atPar = valued.reduce((sum, v) => sum + (v.sale ? (v.h.valueAtParUsd ?? 0) : 0), 0);
  const atExit = valued.reduce((sum, v) => sum + (v.sale?.usd ?? 0), 0);
  const totalGap = atPar > 0 ? atPar - atExit : null;
  const mine = wallet.account?.address ?? null;
  // A reply that is not live and lists nothing means the address was never read, which is not the same as holding nothing.
  const unread = result !== null && result.origin !== "live" && (check?.holdings.length ?? 0) === 0;
  const off = unread && result.warnings.some((w) => /switched off/.test(w));
  const stuck = unread || state === "failed" || state === "limited";

  return (
    <div className={styles.check} ref={root}>
      <form className={styles.form} onSubmit={submit} noValidate>
        <div className={ui.field}>
          <label htmlFor={field}>A Solana address. Nothing is signed and no wallet is needed.</label>
          <div className={styles.inputRow}>
            <input
              id={field}
              className={`${ui.input} mono`}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (state === "invalid") setState("idle");
              }}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              inputMode="text"
              aria-invalid={state === "invalid"}
              aria-describedby={`${field}-msg`}
            />
            <button type="submit" className={`${ui.btn} ${ui.btnInk}`} disabled={state === "loading"}>
              {state === "loading" ? "Reading" : "Check"}
            </button>
          </div>
        </div>
        <p id={`${field}-msg`} className={styles.msg} role="status">
          {state === "invalid"
            ? "That is not a Solana address. One is 32 to 44 letters and digits, with no 0, O, I or l."
            : state === "limited"
              ? "The RPC node is rate limiting. The last result is still shown; try again in a minute."
              : state === "failed"
                ? "The read failed. The last result is still shown."
                : isPool
                  ? `Filled in: the ${poolName}, the account the issuer's conversion liquidity trades through. It is a pool, not a person's wallet. Paste any address over it.`
                  : ""}
        </p>
        <div className={styles.quick}>
          {mine && mine !== check?.address ? (
            <button
              type="button"
              className={ui.link}
              onClick={() => {
                setText(mine);
                void look(mine);
              }}
            >
              Check the connected wallet
            </button>
          ) : null}
          {check && !isPool ? (
            <button
              type="button"
              className={ui.link}
              onClick={() => {
                setText(poolAddress);
                void look(poolAddress);
              }}
            >
              Back to the pool
            </button>
          ) : null}
        </div>
      </form>

      <div className={`${styles.result} ${state === "loading" && check ? styles.busy : ""}`} aria-busy={state === "loading"}>
        {!check || !result || unread ? (
          <div className={styles.waiting}>
            <div className={styles.resultHead}>
              <p>
                <Addr value={check?.address ?? poolAddress} label={isPool ? "Pool" : "Wallet"} />
              </p>
              <span className={ui.fine}>{state === "loading" ? "Reading the chain" : off ? "Live calls are off" : stuck ? "Not read" : "Reading the chain"}</span>
            </div>
            <div className={`${styles.noneBar} ${stuck && state !== "loading" ? "" : styles.reading}`} aria-hidden="true" />
            {state === "loading" || !stuck ? (
              <p>One read of the token accounts this address owns, then one quote for each holding.</p>
            ) : off ? (
              <p>Live calls are switched off on this server, so no address is read. The rest of the page shows the saved reading.</p>
            ) : (
              <p>
                {state === "limited" ? "The RPC node is rate limiting, so this address could not be read." : "This address could not be read just now."}{" "}
                <button type="button" className={ui.link} onClick={() => void look(text)}>
                  Try again
                </button>
              </p>
            )}
          </div>
        ) : (
          <>
            <div className={styles.resultHead}>
              <p>
                <Addr value={check.address} label={isPool ? "Pool" : "Wallet"} />
                {isPool ? <span className={styles.who}>{poolName}</span> : mine === check.address ? <span className={styles.who}>the connected wallet</span> : null}
              </p>
              <LiveBadge status={result.origin === "live" ? "live" : "snapshot"} asOf={result.asOf} what="Balances read" />
            </div>

            {check.holdings.length === 0 ? (
              <div className={styles.none}>
                <div className={styles.noneBar} aria-hidden="true" />
                <p>{check.note ?? "This address holds neither locked token, so there is nothing under par to count."}</p>
              </div>
            ) : (
              <>
                <ul className={styles.holdings}>
                  {check.holdings.map((h, i) => (
                    <Holding key={h.mint} h={h} index={i} scale={scale} row={rowOf(h)} />
                  ))}
                </ul>
                {totalGap !== null ? (
                  <p className={styles.total}>
                    <span className={`display ${styles.totalFigure}`}>
                      <Count value={totalGap} kind="usd" dp={0} />
                    </span>
                    <span>
                      {isPool ? "is the distance between these tokens at today's price and at par:" : "is what this wallet gives up by selling today instead of at par:"}{" "}
                      <span className="mono">{fmtPct((totalGap / atPar) * 100)}</span> of <span className="mono">{fmtUsd(atPar, 0)}</span>.
                    </span>
                  </p>
                ) : null}
                {check.note ? <p className={ui.fine}>{check.note}</p> : null}
              </>
            )}
            <SourceLine sources={result.sources} own="Dollar values are our arithmetic: balance times the quote, times the share price." />
          </>
        )}
      </div>
    </div>
  );
}
