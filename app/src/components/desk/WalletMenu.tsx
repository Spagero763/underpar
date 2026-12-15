"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { shortAddr } from "@/lib/format";
import { springControl } from "@/lib/motion";
import { useWallet } from "@/lib/wallet";
import ui from "@/components/ui/ui.module.css";
import styles from "./Desk.module.css";

/** Connecting is always the visitor's move: nothing here opens a wallet prompt on its own. */
export function WalletMenu({ allowThrowaway, clusterLabel }: { allowThrowaway: boolean; clusterLabel: string }) {
  const wallet = useWallet();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const account = wallet.account;

  return (
    <div className={styles.walletWrap} ref={wrap}>
      <button
        type="button"
        className={`${ui.btn} ${account ? ui.btnGhost : ui.btnPrimary}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        {account ? (
          <>
            {account.icon ? <span className={styles.walletIcon} style={{ backgroundImage: `url("${account.icon}")` }} aria-hidden="true" /> : null}
            <span className="mono">{shortAddr(account.address)}</span>
          </>
        ) : wallet.connecting ? (
          "Connecting"
        ) : (
          "Connect a wallet"
        )}
      </button>
      <AnimatePresence>
        {open ? (
          <motion.div
            id={id}
            className={`${ui.sheet} ${styles.walletMenu}`}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={springControl}
          >
            {account ? (
              <>
                <p className={styles.walletLine}>
                  <strong>{account.label}</strong>
                  <span className="mono">{account.address}</span>
                </p>
                {account.kind === "throwaway" ? (
                  <p className={ui.fine}>A key made in this tab and held in memory only. Close the tab and it is gone, with anything it holds.</p>
                ) : null}
                <button
                  type="button"
                  className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                  onClick={() => {
                    wallet.disconnect();
                    setOpen(false);
                  }}
                >
                  Disconnect
                </button>
              </>
            ) : (
              <>
                {wallet.options.length > 0 ? (
                  <ul className={styles.walletList}>
                    {wallet.options.map((o) => (
                      <li key={o.name}>
                        <button
                          type="button"
                          disabled={wallet.connecting}
                          onClick={async () => {
                            await wallet.connect(o.name);
                            setOpen(false);
                          }}
                        >
                          <span className={styles.walletIcon} style={{ backgroundImage: `url("${o.icon}")` }} aria-hidden="true" />
                          {o.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.walletNone}>
                    No Solana wallet was found in this browser. Everything on this page can still be read; only signing needs one.
                  </p>
                )}
                {allowThrowaway ? (
                  <div className={styles.throwaway}>
                    <button
                      type="button"
                      className={`${ui.btn} ${ui.btnInk} ${ui.btnSm}`}
                      onClick={async () => {
                        await wallet.startThrowaway();
                        setOpen(false);
                      }}
                    >
                      Use a throwaway wallet
                    </button>
                    <p className={ui.fine}>For {clusterLabel} only. A key made in this tab, held in memory, never stored.</p>
                  </div>
                ) : null}
                {wallet.fault ? <p className={styles.walletFault}>{wallet.fault}</p> : null}
              </>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
