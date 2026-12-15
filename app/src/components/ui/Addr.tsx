import { explorerUrl, type Cluster } from "@/lib/explorer";
import { shortAddr } from "@/lib/format";
import styles from "./ui.module.css";

interface Props {
  value: string;
  kind?: "address" | "tx";
  cluster?: Cluster;
  label?: string;
}

export function Addr({ value, kind = "address", cluster = "mainnet", label }: Props) {
  return (
    <a
      className={styles.addr}
      href={explorerUrl(kind, value, cluster)}
      target="_blank"
      rel="noreferrer"
      title={`${label ?? (kind === "tx" ? "Transaction" : "Account")} ${value} on Solana Explorer`}
    >
      <span className="mono">{shortAddr(value)}</span>
      <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true">
        <path d="M2 1h6v6M8 1 1 8" fill="none" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    </a>
  );
}
