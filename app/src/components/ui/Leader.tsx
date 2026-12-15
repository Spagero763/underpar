import type { ReactNode } from "react";
import styles from "./ui.module.css";

/** A ledger line: label, dotted leader, figure. Use inside a <dl>. */
export function Leader({ label, children, strong }: { label: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className={`${styles.leader} ${strong ? styles.leaderStrong : ""}`}>
      <dt>{label}</dt>
      <span aria-hidden="true" />
      <dd>{children}</dd>
    </div>
  );
}
