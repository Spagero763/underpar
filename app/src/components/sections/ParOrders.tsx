"use client";

import { useState } from "react";
import Link from "next/link";
import type { CompanyKey, Live, RefusalCheck } from "@underpar/core/types";
import type { MechanismExample } from "@/server/chain";
import type { BookWire, DeskState } from "@/lib/desk-types";
import { useLedger } from "@/components/LedgerProvider";
import { Book, type BookMark } from "@/components/desk/Book";
import { Addr } from "@/components/ui/Addr";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { Segmented } from "@/components/ui/Segmented";
import { SourceLine } from "@/components/ui/SourceLine";
import { clusterName } from "@/lib/explorer";
import { useFetched } from "@/lib/useFetched";
import { Mechanism } from "./Mechanism";
import { Refusal } from "./Refusal";
import ui from "@/components/ui/ui.module.css";
import styles from "./ParOrders.module.css";

interface Props {
  refusal: Record<CompanyKey, Live<RefusalCheck>>;
  examples: Partial<Record<CompanyKey, MechanismExample | null>>;
  desk: DeskState;
}

export function ParOrders({ refusal, examples, desk }: Props) {
  const ledger = useLedger();
  const [pairKey, setPairKey] = useState(desk.pairs[0]?.key ?? "anthropic");
  const pair = desk.pairs.find((p) => p.key === pairKey) ?? desk.pairs[0]!;
  const fetched = useFetched<Live<BookWire>>(desk.deployed ? `/api/orders?pair=${pair.key}` : null, 8_000);
  const book = fetched.value;
  const row = pair.company ? ledger.value.data.rows.find((r) => r.company === pair.company) : undefined;
  const names = Object.fromEntries(ledger.value.data.rows.map((r) => [r.company, r.pair.companyName])) as Record<CompanyKey, string>;
  const example = examples.anthropic ?? examples.spacex ?? null;

  const marks: BookMark[] = [];
  if (row) {
    marks.push({ label: "The pool pays", price: row.gapNow.ratioOfPar, tone: "live" });
    if (row.issuer?.markDiscountNowPct != null) {
      marks.push({ label: "The issuer's mark", price: 1 - row.issuer.markDiscountNowPct / 100, tone: "ink" });
    }
  }

  return (
    <div className={styles.orders}>
      <div className={styles.pairRow}>
        <div className={styles.block}>
          <h3 className="display">Ask the largest router for a limit order</h3>
          <p className={styles.blockLede}>
            Jupiter routes swaps of these tokens, and its quotes are what the ledger shows. Its limit orders are another matter.
            This is the request and the answer, word for word.
          </p>
          <Refusal initial={refusal} names={names} />
          <SourceLine sources={[refusal.anthropic.data.source, refusal.spacex.data.source]} />
        </div>

        <div className={styles.block}>
          <h3 className="display">What a par order does instead</h3>
          <p className={styles.blockLede}>
            An order here is a price in fractions of par, kept in escrow by a program that anyone can fill against. The share
            price can move all day; the order still means the same thing.
          </p>
          {example ? (
            <Mechanism ex={example} />
          ) : (
            <p className={ui.notice} role="status">
              <span>The worked order needs the mint&apos;s terms, and the last reading did not carry them.</span>
            </p>
          )}
        </div>
      </div>

      <div className={styles.bookBlock}>
        <div className={styles.bookHead}>
          <div>
            <h3 className="display">The book, hanging under par</h3>
            <p className={styles.blockLede}>
              {desk.deployed ? (
                <>
                  Every resting order of the program <Addr value={desk.programId!} cluster={desk.cluster} label="Program" /> on{" "}
                  {clusterName(desk.cluster)}, read from the chain.
                </>
              ) : (
                "The program is built and tested, and no public cluster has it yet. Until one does, the frame below shows only the two prices an order would hang between."
              )}
            </p>
          </div>
          <div className={styles.bookTools}>
            {desk.pairs.length > 1 ? (
              <Segmented label="Pair" size="sm" value={pair.key} onChange={setPairKey} options={desk.pairs.map((p) => ({ value: p.key, label: p.name }))} />
            ) : null}
            {desk.deployed && book ? <LiveBadge status={fetched.fault ? (/rate/.test(fetched.fault) ? "limited" : "unreachable") : "live"} asOf={book.asOf} what="Book read" /> : null}
          </div>
        </div>
        <Book
          pair={pair}
          asks={book?.data.asks ?? []}
          bids={book?.data.bids ?? []}
          marks={marks}
          height={320}
          empty={
            !desk.deployed
              ? "No orders to show: the program has no public address yet."
              : fetched.loading && !book
                ? "Reading the chain"
                : fetched.fault && !book
                  ? fetched.fault === "status 503"
                    ? "Live calls are switched off on this server, so the book was not read."
                    : fetched.fault === "rate limited"
                      ? "The public node is limiting requests. The book is read again in a few seconds."
                      : "The chain could not be read just now."
                  : "Nothing rests on this pair right now. The first order can be yours."
          }
        />
        <div className={styles.bookFoot}>
          <Link href="/desk" className={`${ui.btn} ${ui.btnInk}`}>
            Open the order desk
          </Link>
          <p>
            {desk.deployed
              ? "Place, fill and cancel from your own wallet. Reading needs no wallet at all."
              : "The desk prices an order in the program's own arithmetic today, and places it once an address exists."}
          </p>
        </div>
        {book ? <SourceLine sources={book.sources} own="Prices as fractions of par are our arithmetic on the order accounts." /> : null}
      </div>
    </div>
  );
}
