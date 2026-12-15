import Link from "next/link";
import styles from "./Footer.module.css";

export function Footer() {
  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
        <div className={styles.mark}>
          <span className="display">Underpar</span>
          <p>A lock-up ledger for pre-IPO tokens on Solana, and a small order program that rests under the line.</p>
        </div>

        <nav className={styles.cols} aria-label="Footer">
          <ul>
            <li>
              <Link href="/#listings">The two listings</Link>
            </li>
            <li>
              <Link href="/#ledger">The ledger</Link>
            </li>
            <li>
              <Link href="/#carry">The carry</Link>
            </li>
            <li>
              <Link href="/#orders">Par orders</Link>
            </li>
          </ul>
          <ul>
            <li>
              <Link href="/#wallet">Wallet check</Link>
            </li>
            <li>
              <Link href="/#next">The next listing</Link>
            </li>
            <li>
              <Link href="/#proof">Proof and limits</Link>
            </li>
            <li>
              <Link href="/desk">Order desk</Link>
            </li>
          </ul>
        </nav>

        <div className={styles.small}>
          <p>
            Underpar shows numbers. It is not investment advice. The tokens it describes are not offered to US persons.
          </p>
          <p>
            <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
              Data by CoinGecko API
            </a>
            .{" "}
            <a href="https://www.geckoterminal.com" target="_blank" rel="noreferrer">
              On-chain data by GeckoTerminal
            </a>
            . Quotes from the Jupiter API. Mint terms and orders read from Solana. Every other figure is computed by Underpar
            from those.
          </p>
        </div>
      </div>
    </footer>
  );
}
