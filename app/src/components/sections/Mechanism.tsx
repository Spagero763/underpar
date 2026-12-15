"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { LayoutGroup, motion, useInView, useReducedMotion } from "framer-motion";
import type { MechanismExample } from "@/server/chain";
import { fmtNum, fmtPct, fmtRatio } from "@/lib/format";
import { springLayout } from "@/lib/motion";
import styles from "./Mechanism.module.css";

const STEPS = ["Start", "Place", "Fill", "Cancel"] as const;
const FLOOR = 0.5;
const DROP = 150;

function depth(ratio: number): number {
  return ((1 - Math.min(1, Math.max(FLOOR, ratio))) / (1 - FLOOR)) * DROP;
}

type Where = "maker" | "vault" | "taker" | "issuer";

export function Mechanism({ ex }: { ex: MechanismExample }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -30% 0px" });
  const [step, setStep] = useState(0);
  const touched = useRef(false);

  useEffect(() => {
    if (!inView || reduced) return;
    const a = window.setTimeout(() => !touched.current && setStep(1), 700);
    const b = window.setTimeout(() => !touched.current && setStep(2), 2600);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [inView, reduced]);

  const go = (s: number) => {
    touched.current = true;
    setStep(s);
  };

  const fee = ex.placed - ex.escrowed;
  const taken: Where = step >= 2 ? "taker" : step >= 1 ? "vault" : "maker";
  const rest: Where = step >= 3 ? "maker" : step >= 1 ? "vault" : "maker";
  const feeAt: Where = step >= 1 ? "issuer" : "maker";
  const paid: Where = step >= 2 ? "maker" : "taker";

  const eq = (v: number, dp = 2) => (
    <>
      {fmtNum(v, dp).replace(/\.?0+$/, "")}
      <span className={styles.unit}> share-eq.</span>
    </>
  );
  const shares = `${fmtNum(ex.takerPays, 3)} ${ex.ticker}`;
  const makerHolds = [
    eq(ex.placed),
    "all in the vault",
    shares,
    <>
      {eq(ex.returned, 3)} and {shares}
    </>,
  ][step]!;
  const vaultHolds = ["empty", eq(ex.escrowed), eq(ex.left), "closed"][step]!;
  const takerHolds = step >= 2 ? eq(ex.takerReceives) : shares;
  const feeKept = [0, fee, fee + ex.filled - ex.takerReceives, fee + ex.filled - ex.takerReceives + ex.left - ex.returned][step]!;

  const chunk = (id: string, where: Where, at: Where, amount: number, kind: "lock" | "share" | "fee") =>
    where === at ? (
      <motion.span
        key={id}
        layoutId={`mech-${id}`}
        className={`${styles.chunk} ${styles[kind]}`}
        style={{ "--n": amount } as CSSProperties}
        transition={springLayout}
      />
    ) : null;

  const text = [
    <>
      A holder has <b className="mono">{fmtNum(ex.placed, 0)}</b> share-equivalents of {ex.tokenName}. The pool pays{" "}
      <b className="mono">{fmtRatio(ex.poolPrice)}</b> of a share for each. The holder would sooner wait for{" "}
      <b className="mono">{fmtRatio(ex.price)}</b>, {ex.priceWhy}.
    </>,
    <>
      The order goes into a vault that only the program can move. <b className="mono">{fmtNum(ex.escrowed, 2)}</b> arrive: the
      mint keeps its <b className="mono">{fmtPct(ex.feePct, 0)}</b> on every transfer, this one included. The order now hangs at{" "}
      <b className="mono">{fmtRatio(ex.price)}</b>, above the pool.
    </>,
    <>
      A taker lifts <b className="mono">{fmtNum(ex.filled, 0)}</b>. The program reads the multiplier from the mint in that
      instant (<b className="mono">{fmtNum(ex.multiplier, 0)}</b> now), and moves both legs in one transaction or neither. The
      maker receives <b className="mono">{fmtNum(ex.makerReceives, 3)}</b> {ex.ticker}; the pool would have paid{" "}
      <b className="mono">{fmtNum(ex.poolWouldPay, 3)}</b>. The taker gets <b className="mono">{fmtNum(ex.takerReceives, 2)}</b>{" "}
      after the mint&apos;s fee.
    </>,
    <>
      The maker can take the rest back at any time. <b className="mono">{fmtNum(ex.returned, 3)}</b> of the{" "}
      <b className="mono">{fmtNum(ex.left, 1)}</b> come home, because the way back is a transfer too. The vault and the order
      account close and their rent returns.
    </>,
  ];

  return (
    <div className={styles.mech} ref={ref}>
      <LayoutGroup id="mechanism">
        <div
          className={styles.stage}
          role="img"
          aria-label={`A par order in four steps. ${fmtNum(ex.placed, 0)} share-equivalents are offered at ${fmtRatio(ex.price)} of par, ${fmtNum(
            ex.escrowed,
            2,
          )} reach the vault, a taker takes ${fmtNum(ex.filled, 0)} and pays ${fmtNum(ex.takerPays, 3)} ${ex.ticker}, and the maker cancels the rest.`}
        >
          <p className={styles.parLabel}>
            <span className="mono">1.00</span> par
          </p>

          <div className={styles.hang} style={{ height: depth(ex.price) + 46 }}>
            <span className={styles.cord} />
            <span className={styles.cord} />
            <div className={styles.shelf}>
              <div className={styles.row}>
                {chunk("taken", taken, "vault", ex.filled, "lock")}
                {chunk("rest", rest, "vault", ex.left, "lock")}
              </div>
            </div>
            <p className={styles.shelfLabel}>
              Vault, at <span className="mono">{fmtRatio(ex.price)}</span>
              <span className={`mono ${styles.holds}`}>{vaultHolds}</span>
            </p>
          </div>
          <p className={styles.pool} style={{ top: depth(ex.poolPrice) }}>
            <span>
              The pool pays <span className="mono">{fmtRatio(ex.poolPrice)}</span>
            </span>
          </p>

          <div className={`${styles.station} ${styles.maker}`}>
            <div className={styles.row}>
              {chunk("taken", taken, "maker", ex.filled, "lock")}
              {chunk("rest", rest, "maker", ex.left, "lock")}
              {chunk("fee", feeAt, "maker", fee, "fee")}
            </div>
            <div className={styles.row}>{chunk("paid", paid, "maker", ex.takerPays, "share")}</div>
            <p className={styles.who}>
              Maker <span className={`mono ${styles.holds}`}>{makerHolds}</span>
            </p>
          </div>

          <div className={`${styles.station} ${styles.issuer}`}>
            <div className={styles.row}>{chunk("fee", feeAt, "issuer", fee, "fee")}</div>
            <p className={styles.who}>
              <span className={styles.wide}>Fee kept by the mint</span>
              <span className={styles.narrow}>Mint fee</span> <span className={`mono ${styles.holds}`}>{feeKept > 0 ? eq(feeKept, 3) : "none yet"}</span>
            </p>
          </div>

          <div className={`${styles.station} ${styles.taker}`}>
            <div className={styles.row}>{chunk("taken", taken, "taker", ex.filled, "lock")}</div>
            <div className={styles.row}>{chunk("paid", paid, "taker", ex.takerPays, "share")}</div>
            <p className={styles.who}>
              Taker <span className={`mono ${styles.holds}`}>{takerHolds}</span>
            </p>
          </div>
        </div>
      </LayoutGroup>

      <div className={styles.legend} aria-hidden="true">
        <span>
          <i className={styles.lock} /> locked token
        </span>
        <span>
          <i className={styles.share} /> {ex.ticker} shares
        </span>
      </div>

      <div className={styles.steps} role="tablist" aria-label="Steps of a par order">
        {STEPS.map((name, i) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={step === i}
            className={step === i ? styles.on : undefined}
            onClick={() => go(i)}
          >
            <span className="mono">{i + 1}</span>
            {name}
          </button>
        ))}
      </div>
      <p className={styles.text} role="tabpanel" aria-live="polite">
        {text[step]}
      </p>
    </div>
  );
}
