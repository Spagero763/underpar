"use client";

import type { LiveStatus } from "@/lib/useLive";
import { fmtDateTime, fmtTime } from "@/lib/format";
import styles from "./ui.module.css";

interface Props {
  status: LiveStatus;
  asOf: string;
  what?: string;
}

export function LiveBadge({ status, asOf, what = "Read" }: Props) {
  if (status === "live") {
    return (
      <span className={`${styles.badge} ${styles.badgeLive}`}>
        <span className={styles.badgeDot} aria-hidden="true" />
        <span>
          Live. {what} {fmtTime(asOf)}
        </span>
      </span>
    );
  }
  const reason =
    status === "limited"
      ? "The source is rate limiting; showing the saved reading of"
      : status === "unreachable"
        ? "The live read failed; showing the last reading, from"
        : "Saved reading of";
  return (
    <span className={`${styles.badge} ${status === "snapshot" ? "" : styles.badgeWarn}`}>
      <span className={styles.badgeDot} aria-hidden="true" />
      <span>
        {reason} {fmtDateTime(asOf)}
      </span>
    </span>
  );
}
