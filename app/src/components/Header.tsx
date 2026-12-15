"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useScroll } from "framer-motion";
import { useLedger } from "@/components/LedgerProvider";
import { fmtRatio } from "@/lib/format";
import { springControl, springDrop } from "@/lib/motion";
import styles from "./Header.module.css";

const NAV = [
  { href: "/#listings", label: "Listings" },
  { href: "/#ledger", label: "Ledger" },
  { href: "/#carry", label: "Carry" },
  { href: "/#orders", label: "Par orders" },
  { href: "/#wallet", label: "Wallet check" },
  { href: "/#proof", label: "Proof" },
];

const GAUGE_H = 46;
const GAUGE_FLOOR = 0.5;

function depth(ratio: number): number {
  const clamped = Math.min(1, Math.max(GAUGE_FLOOR, ratio));
  return ((1 - clamped) / (1 - GAUGE_FLOOR)) * GAUGE_H;
}

function Gauge() {
  const { value } = useLedger();
  const reduced = useReducedMotion();
  return (
    <Link href="/#ledger" className={styles.gauge} aria-label="Today's distance under par, from the ledger">
      {value.data.rows.map((row, i) => {
        const y = depth(row.gapNow.ratioOfPar);
        return (
          <span key={row.company} className={styles.plumb}>
            <svg width="12" height={GAUGE_H + 8} viewBox={`0 0 12 ${GAUGE_H + 8}`} aria-hidden="true">
              <motion.line
                x1="6"
                x2="6"
                y1="0"
                stroke="var(--lock)"
                strokeWidth="1.25"
                suppressHydrationWarning
                initial={reduced ? false : { y2: 0 }}
                animate={{ y2: y }}
                transition={{ ...springDrop, delay: 0.25 + i * 0.12 }}
              />
              <motion.circle
                cx="6"
                r="3.25"
                fill="var(--lock)"
                suppressHydrationWarning
                initial={reduced ? false : { cy: 0 }}
                animate={{ cy: y }}
                transition={{ ...springDrop, delay: 0.25 + i * 0.12 }}
              />
            </svg>
            <motion.span
              className={styles.plumbLabel}
              suppressHydrationWarning
              initial={reduced ? false : { y: 0, opacity: 0 }}
              animate={{ y: Math.max(0, y - 9), opacity: 1 }}
              transition={{ ...springDrop, delay: 0.25 + i * 0.12 }}
            >
              <span className={styles.plumbTicker}>{row.pair.ticker}</span>
              <span className="mono">{fmtRatio(row.gapNow.ratioOfPar)}</span>
            </motion.span>
          </span>
        );
      })}
    </Link>
  );
}

export function Header() {
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  const pathname = usePathname();
  const onDesk = pathname.startsWith("/desk");

  useMotionValueEvent(scrollY, "change", (y) => {
    setScrolled(y > 12);
  });

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menu]);

  return (
    <header className={`${styles.header} ${scrolled || menu ? styles.scrolled : ""}`}>
      <div className={styles.inner}>
        <Link href="/" className={styles.wordmark} aria-label="Underpar, home">
          <span className="display">Underpar</span>
        </Link>

        <nav className={styles.nav} aria-label="Sections">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href}>
              {n.label}
            </Link>
          ))}
        </nav>

        <div className={styles.right}>
          <Gauge />
          <span className={styles.parLabel} aria-hidden="true">
            <span className="mono">1.00</span> par
          </span>
          <Link href="/desk" className={`${styles.desk} ${onDesk ? styles.deskOn : ""}`} aria-current={onDesk ? "page" : undefined}>
            Order desk
          </Link>
          <button
            type="button"
            className={styles.menuBtn}
            aria-expanded={menu}
            aria-controls="site-menu"
            onClick={() => setMenu((v) => !v)}
          >
            <span className="visually-hidden">{menu ? "Close the menu" : "Open the menu"}</span>
            <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true">
              <motion.path
                d="M0 1h22"
                stroke="currentColor"
                strokeWidth="1.5"
                animate={menu ? { d: "M3 1l16 12" } : { d: "M0 1h22" }}
                transition={springControl}
              />
              <motion.path
                d="M0 13h22"
                stroke="currentColor"
                strokeWidth="1.5"
                animate={menu ? { d: "M3 13l16 -12" } : { d: "M0 13h22" }}
                transition={springControl}
              />
            </svg>
          </button>
        </div>
      </div>

      <AnimatePresence>
        {menu ? (
          <motion.nav
            id="site-menu"
            className={styles.sheet}
            aria-label="Sections"
            initial={{ height: 0 }}
            animate={{ height: "auto" }}
            exit={{ height: 0 }}
            transition={springControl}
          >
            <ol>
              {[...NAV, { href: "/desk", label: "Order desk" }].map((n, i) => (
                <li key={n.href}>
                  <Link href={n.href} onClick={() => setMenu(false)}>
                    <span className="mono">{String(i + 1).padStart(2, "0")}</span>
                    <span className="display">{n.label}</span>
                  </Link>
                </li>
              ))}
            </ol>
          </motion.nav>
        ) : null}
      </AnimatePresence>
    </header>
  );
}
