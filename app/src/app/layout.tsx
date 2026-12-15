import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { display, mono, text } from "./fonts";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Providers } from "@/components/Providers";
import { snapshotLedger } from "@/server/data";
import "./globals.css";
import styles from "./layout.module.css";

const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:5210";
const description =
  "A lock-up ledger for pre-IPO tokens on Solana. The gap to par, the issuer's conversion plan, the price a sale really gets, the cost of a hedge, and resting orders at a fraction of par.";

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: "Underpar: the lock-up ledger for pre-IPO tokens", template: "%s | Underpar" },
  description,
  applicationName: "Underpar",
  openGraph: {
    type: "website",
    siteName: "Underpar",
    title: "Underpar: the lock-up ledger for pre-IPO tokens",
    description,
    url: "/",
  },
  twitter: { card: "summary_large_image", title: "Underpar", description },
};

export const viewport: Viewport = {
  themeColor: "#e9f0e6",
  colorScheme: "only light",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable} ${mono.variable}`}>
      <body>
        <a href="#main" className={styles.skip}>
          Skip to the content
        </a>
        <Providers ledger={snapshotLedger()}>
          <Header />
          <div className={styles.page}>
            <main id="main">{children}</main>
          </div>
          <Footer />
        </Providers>
      </body>
    </html>
  );
}
