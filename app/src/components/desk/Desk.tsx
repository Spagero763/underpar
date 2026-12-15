"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { cancelInstructions, fillInstructions, newOrderId, placeInstruction, tokenBalance, uiAmount } from "@underpar/sdk";
import type { CompanyKey, Live, RefusalCheck } from "@underpar/core/types";
import { useLedger } from "@/components/LedgerProvider";
import { Refusal } from "@/components/sections/Refusal";
import { Addr } from "@/components/ui/Addr";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { Segmented } from "@/components/ui/Segmented";
import { SourceLine } from "@/components/ui/SourceLine";
import { connectionFor, mintOf, orderKeys, submit, TxError, type Stage } from "@/lib/desk";
import type { BookWire, DeskState, OrderWire } from "@/lib/desk-types";
import type { FaucetReply } from "@/lib/faucet-types";
import { clusterName } from "@/lib/explorer";
import { fmtDate, fmtNum, fmtRatio, shortAddr } from "@/lib/format";
import { springLayout } from "@/lib/motion";
import { useFetched } from "@/lib/useFetched";
import { useWallet } from "@/lib/wallet";
import { Book, type BookMark } from "./Book";
import { JupiterBuy } from "./JupiterBuy";
import { Ticket, type FillIntent, type PlaceIntent, type TicketMode } from "./Ticket";
import { WalletMenu } from "./WalletMenu";
import ui from "@/components/ui/ui.module.css";
import styles from "./Desk.module.css";

interface TxState {
  what: string;
  stage: Stage | "done" | "failed";
  signature: string | null;
  message: string | null;
}

const STAGE_TEXT: Record<Stage, string> = {
  building: "Building the transaction",
  signing: "Waiting for the wallet to sign",
  sending: "Sending",
  confirming: "Sent. Waiting for the chain to confirm",
};

interface Props {
  desk: DeskState;
  refusal: Record<CompanyKey, Live<RefusalCheck>>;
}

export function Desk({ desk, refusal }: Props) {
  const ledger = useLedger();
  const wallet = useWallet();
  const account = wallet.account;
  const [pairKey, setPairKey] = useState(desk.pairs[0]?.key ?? "anthropic");
  const pair = desk.pairs.find((p) => p.key === pairKey) ?? desk.pairs[0]!;
  const fetched = useFetched<Live<BookWire>>(`/api/orders?pair=${pair.key}`, desk.deployed ? 6_000 : null);
  const book = fetched.value?.data ?? null;
  const locked = useMemo(() => (book ? mintOf(book.locked) : null), [book]);
  const share = useMemo(() => (book ? mintOf(book.share) : null), [book]);
  const programId = useMemo(() => (desk.programId ? new PublicKey(desk.programId) : null), [desk.programId]);
  const row = pair.company ? ledger.value.data.rows.find((r) => r.company === pair.company) : undefined;
  const names = Object.fromEntries(ledger.value.data.rows.map((r) => [r.company, r.pair.companyName])) as Record<CompanyKey, string>;

  const [mode, setMode] = useState<TicketMode>("sell");
  const [pickedAddress, setPicked] = useState<string | null>(null);
  const [tx, setTx] = useState<TxState | null>(null);
  const [balances, setBalances] = useState<{ owner: string; sol: number; locked: bigint; share: bigint } | null>(null);
  const [balanceFault, setBalanceFault] = useState<"limited" | "failed" | null>(null);
  const [airdrop, setAirdrop] = useState<"idle" | "asking" | "refused">("idle");
  const [faucet, setFaucet] = useState<{ state: "idle" | "asking" | "sent" | "refused"; message: string | null; signature: string | null }>({
    state: "idle",
    message: null,
    signature: null,
  });
  const ticketRef = useRef<HTMLDivElement>(null);

  const orders = useMemo(() => [...(book?.asks ?? []), ...(book?.bids ?? [])], [book]);
  const picked = orders.find((o) => o.address === pickedAddress) ?? null;
  const busy = tx !== null && tx.stage !== "done" && tx.stage !== "failed";
  const refreshBook = fetched.refresh;

  const lockedAddress = book?.locked.address;
  const shareAddress = book?.share.address;
  const readBalances = useCallback(async () => {
    if (!account || !locked || !share) return;
    try {
      const connection = connectionFor(desk.cluster);
      const owner = new PublicKey(account.address);
      const [sol, l, s] = await Promise.all([connection.getBalance(owner), tokenBalance(connection, owner, locked), tokenBalance(connection, owner, share)]);
      setBalances({ owner: account.address, sol: sol / 1e9, locked: l, share: s });
      setBalanceFault(null);
    } catch (e) {
      // the last balances stay on screen; a throttled node answers again within seconds
      setBalanceFault(/429|rate/i.test(e instanceof Error ? e.message : "") ? "limited" : "failed");
    }
    // the mint objects are rebuilt on every book read; their addresses say when to read again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, desk.cluster, lockedAddress, shareAddress]);

  useEffect(() => {
    const first = window.setTimeout(() => void readBalances(), 0);
    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible") void readBalances();
    }, 12_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(tick);
    };
  }, [readBalances]);

  const held = balances && account && balances.owner === account.address ? balances : null;

  const run = async (what: string, build: () => TransactionInstruction[]) => {
    if (!account) return;
    setTx({ what, stage: "building", signature: null, message: null });
    try {
      const signature = await submit(account.address, build(), {
        cluster: desk.cluster,
        sign: wallet.sign,
        onStage: (stage) => setTx({ what, stage, signature: null, message: null }),
      });
      setTx({ what, stage: "done", signature, message: null });
    } catch (e) {
      const err = e instanceof TxError ? e : new TxError(e instanceof Error ? e.message : "The transaction failed.");
      setTx({ what, stage: "failed", signature: err.signature, message: err.message });
    }
    void refreshBook();
    void readBalances();
    // the server holds a book reading for two seconds, so look again once that copy has aged out
    window.setTimeout(() => {
      void refreshBook();
      void readBalances();
    }, 2600);
  };

  const place = (intent: PlaceIntent) => {
    if (!account || !locked || !share || !programId) return;
    void run(intent.summary, () => [
      placeInstruction({
        maker: new PublicKey(account.address),
        giveMint: intent.side === "ask" ? locked : share,
        getMint: intent.side === "ask" ? share : locked,
        id: newOrderId(),
        giveAmount: intent.giveAmount,
        parBps: intent.parBps,
        expiresAt: intent.expiresAt,
        programId,
      }),
    ]);
  };

  const fill = (intent: FillIntent) => {
    if (!account || !locked || !share || !programId) return;
    const ask = intent.order.side === "ask";
    void run(intent.summary, () =>
      fillInstructions({
        taker: new PublicKey(account.address),
        order: orderKeys(intent.order, programId),
        giveMint: ask ? locked : share,
        getMint: ask ? share : locked,
        giveAmount: intent.giveAmount,
        maxPay: intent.maxPay,
        programId,
      }),
    );
  };

  const cancel = (order: OrderWire) => {
    if (!account || !locked || !share || !programId) return;
    void run(`Cancel the ${order.side === "ask" ? "offer" : "bid"} at ${fmtRatio(order.price)}`, () =>
      cancelInstructions({ order: orderKeys(order, programId), giveMint: order.side === "ask" ? locked : share, programId }),
    );
  };

  const pick = (order: OrderWire) => {
    setPicked(order.address);
    setMode("fill");
    ticketRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const askAirdrop = async () => {
    if (!account) return;
    setAirdrop("asking");
    try {
      const connection = connectionFor(desk.cluster);
      await connection.requestAirdrop(new PublicKey(account.address), 1_000_000_000);
      window.setTimeout(() => void readBalances(), 2500);
      setAirdrop("idle");
    } catch {
      setAirdrop("refused");
    }
  };

  const askFaucet = async () => {
    if (!account) return;
    setFaucet({ state: "asking", message: null, signature: null });
    try {
      const res = await fetch("/api/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: account.address }) });
      const body = (await res.json()) as Partial<FaucetReply> & { error?: string };
      if (!res.ok || !body.signature) {
        setFaucet({ state: "refused", message: body.error ?? "The faucet could not send just now.", signature: null });
        return;
      }
      setFaucet({ state: "sent", message: `Sent ${body.sol} SOL, ${body.shareEq} share-equivalents and ${body.shares} ${pair.ticker}.`, signature: body.signature });
      window.setTimeout(() => void readBalances(), 2500);
      window.setTimeout(() => void readBalances(), 7000);
    } catch {
      setFaucet({ state: "refused", message: "The faucet could not be reached.", signature: null });
    }
  };

  const marks: BookMark[] = [];
  if (row) {
    marks.push({ label: "The pool pays", price: row.gapNow.ratioOfPar, tone: "live" });
    if (row.issuer?.markDiscountNowPct != null) marks.push({ label: "The issuer's mark", price: 1 - row.issuer.markDiscountNowPct / 100, tone: "ink" });
  }

  const blocked = !desk.deployed
    ? "The program has no public address yet, so there is nowhere to send this. The figures above are what it would do."
    : !account
      ? "Connect a wallet to sign. Reading needs none."
      : null;
  const where = clusterName(desk.cluster);
  const fundCommand = desk.cluster === "localnet" ? `scripts/local-fund.sh ${account?.address ?? "<address>"}` : `scripts/devnet-mint.sh ${account?.address ?? "<address>"}`;

  return (
    <div className={styles.desk}>
      <header className={styles.head}>
        <div>
          <p className={`${styles.cluster} ${desk.deployed ? (desk.test ? styles.clusterTest : styles.clusterReal) : ""}`}>
            <span aria-hidden="true" />
            {desk.deployed ? `Running on ${where}` : "Not on a public cluster yet"}
          </p>
          <h1 className={`display ${styles.title}`}>
            Order <em>desk</em>
          </h1>
          <p className={styles.where}>
            {desk.deployed && desk.programId ? (
              <>
                Program <Addr value={desk.programId} cluster={desk.cluster} label="Program" /> on {where}.
                {desk.test ? " Test tokens only: nothing here has value." : ""}
              </>
            ) : (
              "Built and tested on a local copy of mainnet. Not on a public cluster yet."
            )}
          </p>
        </div>
        <WalletMenu allowThrowaway={desk.test} clusterLabel={where} />
      </header>

      {!desk.deployed ? (
        <p className={ui.notice} role="status">
          <span>
            <strong>Nothing can be placed from here yet.</strong> The program has no public address. What works today: the
            ticket prices an order in the program&apos;s own arithmetic from the live mint terms, the router&apos;s refusal can be asked
            again, and a purchase through Jupiter is a real swap. The book fills in from the chain once an address exists.
          </span>
        </p>
      ) : null}

      <div className={styles.main}>
        <section className={styles.bookCol} aria-labelledby="desk-book">
          <div className={styles.colHead}>
            <h2 id="desk-book" className="label">
              The book for
            </h2>
            {desk.pairs.length > 1 ? (
              <Segmented
                label="Pair"
                size="sm"
                value={pair.key}
                onChange={(k) => {
                  setPairKey(k);
                  setPicked(null);
                }}
                options={desk.pairs.map((p) => ({ value: p.key, label: p.name }))}
              />
            ) : (
              <strong>{pair.lockedLabel}</strong>
            )}
            <span className={styles.spacer} />
            {!desk.deployed ? null : fetched.value ? (
              <LiveBadge status={fetched.fault ? (/rate/.test(fetched.fault) ? "limited" : "unreachable") : "live"} asOf={fetched.value.asOf} what="Read" />
            ) : (
              <span className={ui.badge}>
                <span className={ui.badgeDot} aria-hidden="true" />
                <span>{!fetched.fault ? "First read under way" : fetched.fault === "status 503" ? "Live calls are off" : "Not read yet, trying again"}</span>
              </span>
            )}
          </div>
          <Book
            pair={pair}
            asks={book?.asks ?? []}
            bids={book?.bids ?? []}
            marks={marks}
            selected={pickedAddress}
            onPick={desk.deployed ? (level) => pick(level.find((o) => o.maker !== account?.address) ?? level[0]!) : undefined}
            height={380}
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
                        : "The chain could not be read just now. Trying again."
                    : "Nothing rests on this pair right now. The first order can be yours."
            }
          />

          {orders.length > 0 ? (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <caption className="visually-hidden">Resting orders on {pair.lockedLabel}</caption>
                <thead>
                  <tr>
                    <th scope="col">Side</th>
                    <th scope="col">Price</th>
                    <th scope="col">Share-equivalents</th>
                    <th scope="col">Maker</th>
                    <th scope="col">Stays open</th>
                    <th scope="col">
                      <span className="visually-hidden">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => {
                    const mine = account?.address === o.maker;
                    return (
                      <tr key={o.address} className={o.address === pickedAddress ? styles.rowOn : undefined}>
                        <th scope="row">{o.side === "ask" ? "Offer" : "Bid"}</th>
                        <td className="mono">{fmtRatio(o.price)}</td>
                        <td className="mono">{fmtNum(o.shareEq, 4).replace(/\.?0+$/, "")}</td>
                        <td>
                          <Addr value={o.maker} cluster={desk.cluster} label="Maker" />
                          {mine ? <span className={styles.mine}>you</span> : null}
                        </td>
                        <td>{o.expiresAt === 0 ? "until cancelled" : fmtDate(o.expiresAt * 1000)}</td>
                        <td>
                          {mine ? (
                            <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`} disabled={busy} onClick={() => cancel(o)}>
                              Cancel
                            </button>
                          ) : (
                            <button type="button" className={`${ui.btn} ${ui.btnInk} ${ui.btnSm}`} onClick={() => pick(o)}>
                              {o.side === "ask" ? "Fill" : "Sell into"}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          {fetched.value ? <SourceLine sources={fetched.value.sources} own="Prices as fractions of par are our arithmetic on the order accounts." /> : null}
        </section>

        <div className={styles.ticketCol} ref={ticketRef}>
          <Ticket
            key={pair.key}
            mode={mode}
            onMode={setMode}
            pair={pair}
            locked={locked}
            share={share}
            row={row}
            picked={picked}
            pickedIsOwn={picked !== null && picked.maker === account?.address}
            balances={held ? { locked: held.locked, share: held.share } : null}
            chainTime={book?.chainTime ?? null}
            rent={book?.rent ?? null}
            where={desk.deployed ? where : "no cluster yet"}
            unread={
              !fetched.fault || book
                ? null
                : fetched.fault === "status 503"
                  ? "Live calls are switched off on this server, so the mint terms were not read and no order can be worked out."
                  : fetched.fault === "rate limited"
                    ? "The public node is limiting requests. The mint terms are read again in a few seconds."
                    : "The mint terms could not be read just now. Trying again."
            }
            blocked={blocked}
            busy={busy}
            onPlace={place}
            onFill={fill}
          />

          <AnimatePresence initial={false}>
            {tx ? (
              <motion.div
                key={tx.what}
                className={`${styles.tx} ${tx.stage === "failed" ? styles.txFailed : ""}`}
                role="status"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={springLayout}
              >
                <p className={styles.txWhat}>{tx.what}</p>
                <p>
                  {tx.stage === "done"
                    ? "Confirmed."
                    : tx.stage === "failed"
                      ? (tx.message ?? "The transaction failed.")
                      : `${STAGE_TEXT[tx.stage]}.`}{" "}
                  {tx.signature ? <Addr kind="tx" value={tx.signature} cluster={desk.cluster} label="Transaction" /> : null}
                </p>
                {busy ? <span className={styles.txBar} aria-hidden="true" /> : null}
              </motion.div>
            ) : null}
          </AnimatePresence>

          {account && locked && share ? (
            <div className={styles.holdings}>
              <h2 className="label">
                In <span className="mono">{shortAddr(account.address)}</span> on {where}
              </h2>
              {held ? (
                <dl>
                  <div>
                    <dt>SOL</dt>
                    <dd className="mono">{fmtNum(held.sol, 4)}</dd>
                  </div>
                  <div>
                    <dt>{pair.lockedLabel}</dt>
                    <dd className="mono">{fmtNum(uiAmount(held.locked, locked), 4)}</dd>
                  </div>
                  <div>
                    <dt>{pair.ticker}</dt>
                    <dd className="mono">{fmtNum(uiAmount(held.share, share), 4)}</dd>
                  </div>
                </dl>
              ) : balanceFault ? null : (
                <p className={ui.fine}>Reading balances.</p>
              )}
              {balanceFault ? (
                <p className={ui.fine} role="status">
                  {balanceFault === "limited" ? "The public node is limiting requests." : "The chain could not be read just now."}{" "}
                  {held ? "These balances are the last ones read; they are read again in a few seconds." : "Balances are read again in a few seconds."}
                </p>
              ) : null}
              {desk.faucet ? (
                <div className={styles.fund}>
                  <button type="button" className={`${ui.btn} ${ui.btnInk} ${ui.btnSm}`} onClick={askFaucet} disabled={faucet.state === "asking" || faucet.state === "sent"}>
                    {faucet.state === "asking" ? "Sending" : "Get test SOL and test tokens"}
                  </button>
                  <p className={ui.fine} role="status">
                    {faucet.message ?? "One request per address a day. The tokens are a mock pair made for this test and have no value."}{" "}
                    {faucet.signature ? <Addr kind="tx" value={faucet.signature} cluster={desk.cluster} label="Transaction" /> : null}
                  </p>
                </div>
              ) : desk.test ? (
                <div className={styles.fund}>
                  <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`} onClick={askAirdrop} disabled={airdrop === "asking"}>
                    {airdrop === "asking" ? "Asking the faucet" : "Get 1 test SOL"}
                  </button>
                  {airdrop === "refused" ? <p className={ui.fine}>The faucet said no. It limits how often it gives; try later.</p> : null}
                  <p className={ui.fine}>
                    {desk.cluster === "localnet"
                      ? "Test tokens on a local chain come from its own treasury, sent from a terminal in the repository:"
                      : "This server holds no faucet key, so test tokens are minted from a terminal in the repository:"}
                  </p>
                  <code className={`mono ${styles.command}`}>{fundCommand}</code>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {desk.proof ? (
        <section className={styles.proof} aria-labelledby="desk-proof">
          <h2 id="desk-proof" className="display">
            A recorded run on {where}
          </h2>
          <p>
            One order placed, part of it filled, the rest cancelled, by two test wallets. Each step is a transaction anyone
            can open.{desk.faucet ? "" : " This server hands out no test funds, so this run is the way to see the program work without a terminal."}
          </p>
          <ul>
            <li>
              Order <Addr value={desk.proof.order} cluster={desk.cluster} label="Order account" />
            </li>
            <li>
              Place <Addr kind="tx" value={desk.proof.place} cluster={desk.cluster} />
            </li>
            <li>
              Fill <Addr kind="tx" value={desk.proof.fill} cluster={desk.cluster} />
            </li>
            <li>
              Cancel <Addr kind="tx" value={desk.proof.cancel} cluster={desk.cluster} />
            </li>
          </ul>
        </section>
      ) : null}

      <div className={styles.lower}>
        <section aria-labelledby="desk-buy" className={styles.lowerBlock}>
          <h2 id="desk-buy" className="display">
            Buy the locked token
          </h2>
          <p className={styles.lowerLede}>
            A swap on mainnet through Jupiter, signed by your own wallet. This is how a buyer gets in today; a bid on the book
            above is how one waits for a better price.
          </p>
          <JupiterBuy />
        </section>
        <section aria-labelledby="desk-refusal" className={styles.lowerBlock}>
          <h2 id="desk-refusal" className="display">
            Why not a Jupiter limit order
          </h2>
          <p className={styles.lowerLede}>Because Jupiter will not build one for these mints. Ask it yourself.</p>
          <Refusal initial={refusal} names={names} />
        </section>
      </div>

      <p className={styles.back}>
        <Link href="/#orders" className={ui.link}>
          How a par order works
        </Link>
        <Link href="/#wallet" className={ui.link}>
          Check what a wallet is giving up
        </Link>
      </p>
    </div>
  );
}
