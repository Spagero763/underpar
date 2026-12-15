import type { Metadata } from "next";
import Link from "next/link";
import ui from "@/components/ui/ui.module.css";
import styles from "./not-found.module.css";

export const metadata: Metadata = { title: "No such page" };

export default function NotFound() {
  return (
    <div className={styles.lost}>
      <div className={styles.chart} aria-hidden="true">
        <span className={styles.parLabel}>1.00 par</span>
        <span className={styles.line} />
        <span className={styles.weight} />
        <span className={styles.floor}>0.00</span>
      </div>
      <div className={styles.words}>
        <h1 className="display">
          Nothing rests <em>here</em>
        </h1>
        <p>
          This address has no page under it. The line dropped all the way and found nothing. The ledger and the order desk are
          where they were.
        </p>
        <p className={styles.links}>
          <Link href="/" className={`${ui.btn} ${ui.btnInk}`}>
            Back to the ledger
          </Link>
          <Link href="/desk" className={`${ui.btn} ${ui.btnGhost}`}>
            Order desk
          </Link>
        </p>
      </div>
    </div>
  );
}
