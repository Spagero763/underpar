"use client";

import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import type { CompanyKey, Live, RefusalCheck } from "@underpar/core/types";
import { Segmented } from "@/components/ui/Segmented";
import { fmtDateTime } from "@/lib/format";
import { bodyText } from "@/lib/sources";
import { useLive } from "@/lib/useLive";
import ui from "@/components/ui/ui.module.css";
import styles from "./Refusal.module.css";

function pretty(body: string | null): string {
  if (!body) return "";
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function Slip({ company, initial }: { company: CompanyKey; initial: Live<RefusalCheck> }) {
  const reduced = useReducedMotion();
  const live = useLive(`/api/refusal?company=${company}`, initial, 600_000);
  const check = live.value.data;
  const request = pretty(bodyText(check.source));
  const answer = JSON.stringify({ error: check.message, code: check.code });
  const stale = live.status !== "live";

  return (
    <div className={`${ui.sheet} ${styles.slip}`}>
      <div className={styles.part}>
        <p className={styles.partHead}>
          <span className="label">We ask</span>
          <span className="mono">POST {new URL(check.source.url).host + new URL(check.source.url).pathname}</span>
        </p>
        <pre className={`mono ${styles.code}`} aria-label="Request body">
          {request}
        </pre>
      </div>

      <div className={`${styles.part} ${styles.answer}`} aria-live="polite">
        <p className={styles.partHead}>
          <span className="label">Jupiter answers</span>
          <span className="mono">HTTP {check.httpStatus}</span>
        </p>
        <AnimatePresence mode="wait" initial={false}>
          {live.loading ? (
            <motion.p key="wait" className={styles.waiting} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              Asking again
            </motion.p>
          ) : (
            <motion.p
              key={check.source.fetchedAt}
              className={`mono ${check.refused ? styles.refused : styles.accepted}`}
              suppressHydrationWarning
              initial={reduced ? false : { clipPath: "inset(0 100% 0 0)" }}
              animate={{ clipPath: "inset(0 0% 0 0)" }}
              transition={{ duration: 0.7, ease: [0.22, 0.9, 0.3, 1] }}
            >
              {check.refused ? answer : "The order was accepted. The refusal described here no longer holds; treat this section as out of date."}
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      <div className={styles.part}>
        <p className={styles.partHead}>
          <span className="label">The same request for SOL into USDC</span>
          <span className="mono">HTTP {check.control.httpStatus}</span>
        </p>
        <p className={styles.control}>
          {check.control.accepted
            ? `Accepted${check.control.hasTransaction ? ", with a transaction to sign" : ""}. The endpoint works; it is the mint it turns down.`
            : "This control request failed too, so the refusal above may be the endpoint and not the mint."}
        </p>
      </div>

      <div className={styles.foot}>
        <p>
          {stale ? "Recorded" : "Asked"} {fmtDateTime(check.source.fetchedAt)}. Build only: the maker is an address nobody holds a
          key for, and nothing is signed or sent.
          {live.fault ? " The last attempt to ask again failed; this is the previous answer." : ""}
        </p>
        <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`} onClick={live.refresh} disabled={live.loading}>
          {live.loading ? "Asking" : "Ask again"}
        </button>
      </div>
    </div>
  );
}

export function Refusal({ initial, names }: { initial: Record<CompanyKey, Live<RefusalCheck>>; names: Record<CompanyKey, string> }) {
  const [company, setCompany] = useState<CompanyKey>("anthropic");
  return (
    <div className={styles.refusal}>
      <div className={styles.pick}>
        <Segmented
          label="Token to place a limit order on"
          size="sm"
          value={company}
          onChange={setCompany}
          options={(Object.keys(names) as CompanyKey[]).map((c) => ({ value: c, label: names[c] }))}
        />
      </div>
      <Slip key={company} company={company} initial={initial[company]} />
    </div>
  );
}
