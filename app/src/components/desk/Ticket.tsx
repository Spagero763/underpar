"use client";

import { useId, useMemo, useState } from "react";
import { due, grossFor, largestFillFor, quoteFill, rawAmount, transferFee, uiAmount } from "@underpar/sdk";
import type { LedgerRow } from "@underpar/core/types";
import type { Mint } from "@/lib/desk";
import type { DeskPair, OrderWire, RentWire } from "@/lib/desk-types";
import { Leader } from "@/components/ui/Leader";
import { Segmented } from "@/components/ui/Segmented";
import { fmtNum, fmtPct, fmtRatio } from "@/lib/format";
import ui from "@/components/ui/ui.module.css";
import styles from "./Desk.module.css";

export type TicketMode = "sell" | "bid" | "fill";

export interface PlaceIntent {
  side: "ask" | "bid";
  giveAmount: bigint;
  parBps: number;
  expiresAt: bigint;
  summary: string;
}

export interface FillIntent {
  order: OrderWire;
  giveAmount: bigint;
  maxPay: bigint;
  summary: string;
}

interface Props {
  mode: TicketMode;
  onMode: (m: TicketMode) => void;
  pair: DeskPair;
  locked: Mint | null;
  share: Mint | null;
  row: LedgerRow | undefined;
  picked: OrderWire | null;
  pickedIsOwn: boolean;
  balances: { locked: bigint; share: bigint } | null;
  chainTime: number | null;
  rent: RentWire | null;
  /** where a signature would land, in words */
  where: string;
  /** why the mint terms are missing, when the book read failed rather than being under way */
  unread: string | null;
  /** why the button cannot be pressed, or null when it can */
  blocked: string | null;
  busy: boolean;
  onPlace: (intent: PlaceIntent) => void;
  onFill: (intent: FillIntent) => void;
}

const EXPIRY = [
  { value: "0", label: "Until cancelled" },
  { value: "1", label: "1 day" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
];

// The lines of an offer with every figure at zero, laid out unseen while the mint terms are read,
// so the ticket is already the height it will be when they arrive.
const HOLD = [
  ["Leaves your wallet", "0"],
  ["Reaches the vault after the 0% transfer fee", "0.00"],
  ["If all of it is filled, you receive", "0.000 MSHARE"],
  ["If you cancel instead, you get back 0.00% less", "0.0000"],
  ["Rent held while it is open, returned when it closes", "0.000000 SOL"],
] as const;

function parsePrice(text: string): number | null {
  if (!/^\d*(\.\d+)?$/.test(text.trim()) || text.trim() === "") return null;
  const v = Number(text);
  return Number.isFinite(v) && v > 0 && v <= 5 ? v : null;
}

const show = (raw: bigint, mint: Mint, dp = 4) => fmtNum(uiAmount(raw, mint), dp).replace(/\.?0+$/, "");

export function Ticket({ mode, onMode, pair, locked, share, row, picked, pickedIsOwn, balances, chainTime, rent, where, unread, blocked, busy, onPlace, onFill }: Props) {
  const ids = useId();
  const mark = row?.issuer?.markDiscountNowPct ?? null;
  const pool = row?.gapNow.ratioOfPar ?? null;
  const [amount, setAmount] = useState("1");
  const [price, setPrice] = useState(() => (mark !== null ? (1 - mark / 100).toFixed(3) : "0.900"));
  const [expiry, setExpiry] = useState("0");
  const [take, setTake] = useState("");

  const lockedSym = pair.company ? "share-equivalents" : "MLOCK share-equivalents";
  const ticker = pair.ticker;
  const feePct = (locked?.transferFee?.basisPoints ?? 0) / 100;
  const fee = feePct / 100;
  // what a sender must add so that the receiver ends with the whole amount, and what two fees in a row take
  const grossUpPct = fee > 0 ? (fee / (1 - fee)) * 100 : 0;
  const thereAndBackPct = (1 - (1 - fee) ** 2) * 100;
  const sol = (lamports: number) => `${fmtNum(lamports / 1e9, 6)} SOL`;

  const calc = useMemo(() => {
    if (!locked || !share) return { error: unread ?? "Reading the mint terms", lines: [] as { label: string; value: string; strong?: boolean }[], intent: null };
    const refusal = locked.wire.refusal ?? share.wire.refusal;
    if (refusal) return { error: `The program refuses this mint (${refusal}).`, lines: [], intent: null };
    if (locked.wire.paused || share.wire.paused) return { error: "The issuer has paused this mint. No transfer of it can succeed until it is unpaused.", lines: [], intent: null };

    if (mode === "fill") {
      if (!picked) return { error: "Pick an order from the book first.", lines: [], intent: null };
      if (pickedIsOwn) return { error: "This order is yours. It can be cancelled from the table; it cannot be filled from the wallet that placed it.", lines: [], intent: null };
      const all = take.trim() === "";
      if (picked.side === "ask") {
        const left = BigInt(picked.remainingRaw);
        const want = all ? left : rawAmount(take, locked);
        if (want === null || want <= 0n) return { error: "Enter how many share-equivalents to take.", lines: [], intent: null };
        const giveAmount = want > left ? left : want;
        const q = quoteFill(picked.parBps, giveAmount, locked, share);
        if (!q) return { error: "That amount does not fit the program's arithmetic.", lines: [], intent: null };
        const short = balances && balances.share < q.pay ? `This wallet holds ${show(balances.share, share)} ${ticker}; the fill needs ${show(q.pay, share)}.` : null;
        return {
          error: short,
          lines: [
            { label: "Leaves the vault", value: `${show(q.giveAmount, locked)}` },
            { label: `You pay, at ${fmtRatio(picked.price)}`, value: `${show(q.pay, share)} ${ticker}`, strong: true },
            { label: feePct > 0 ? `You receive after the ${fmtPct(feePct, 0)} transfer fee` : "You receive", value: `${show(q.takerReceives, locked)}` },
          ],
          intent: short ? null : ({ order: picked, giveAmount: q.giveAmount, maxPay: q.pay, summary: `Fill ${show(q.giveAmount, locked)} at ${fmtRatio(picked.price)}` } as FillIntent),
        };
      }
      const sell = all ? 1n << 62n : rawAmount(take, locked);
      if (sell === null || sell <= 0n) return { error: "Enter how many share-equivalents to sell into the bid.", lines: [], intent: null };
      const q = largestFillFor(sell, BigInt(picked.remainingRaw), picked.parBps, share, locked);
      if (!q || q.giveAmount <= 0n) return { error: "That is too small to buy a single unit of the bid.", lines: [], intent: null };
      const short = balances && balances.locked < q.pay ? `This wallet holds ${show(balances.locked, locked)} share-equivalents; the fill needs ${show(q.pay, locked)}.` : null;
      return {
        error: short,
        lines: [
          { label: "You send", value: `${show(q.pay, locked)}`, strong: true },
          { label: feePct > 0 ? `The bidder receives; the ${fmtPct(feePct, 0)} transfer fee is yours, ${fmtPct(grossUpPct, 4)} on top` : "The bidder receives", value: `${show(q.due, locked)}` },
          { label: `You receive, at ${fmtRatio(picked.price)}`, value: `${show(q.takerReceives, share)} ${ticker}` },
        ],
        intent: short ? null : ({ order: picked, giveAmount: q.giveAmount, maxPay: q.pay, summary: `Sell ${show(q.pay, locked)} into the bid at ${fmtRatio(picked.price)}` } as FillIntent),
      };
    }

    const p = parsePrice(price);
    if (p === null) return { error: "Enter a price as a fraction of par, such as 0.850.", lines: [], intent: null };
    const size = rawAmount(amount, locked);
    if (size === null || size <= 0n) return { error: "Enter an amount in share-equivalents.", lines: [], intent: null };
    // the expiry is stamped when the button is pressed, not while typing
    const expiresAt = 0n;

    if (mode === "sell") {
      const parBps = Math.round(p * 10_000);
      const escrowed = size - transferFee(size, locked.transferFee);
      const receive = due(escrowed, parBps, locked, share);
      if (receive === null || parBps <= 0) return { error: "That price and amount do not fit the program's arithmetic.", lines: [], intent: null };
      const short = balances && balances.locked < size ? `This wallet holds ${show(balances.locked, locked)} share-equivalents.` : null;
      const lines = [
        { label: "Leaves your wallet", value: show(size, locked) },
        { label: feePct > 0 ? `Reaches the vault after the ${fmtPct(feePct, 0)} transfer fee` : "Reaches the vault", value: show(escrowed, locked) },
        { label: "If all of it is filled, you receive", value: `${show(receive, share)} ${ticker}`, strong: true },
      ];
      if (pool !== null) {
        lines.push({ label: `The pool would pay now, at ${fmtRatio(pool)}`, value: `${fmtNum(uiAmount(size, locked) * pool, 4)} ${ticker}` });
      }
      if (feePct > 0) {
        const back = escrowed - transferFee(escrowed, locked.transferFee);
        lines.push({ label: `If you cancel instead, you get back ${fmtPct(thereAndBackPct, 2)} less`, value: show(back, locked) });
      }
      if (rent) lines.push({ label: "Rent held while it is open, returned when it closes", value: sol(rent.order + rent.lockedVault) });
      return {
        error: short,
        lines,
        intent: short ? null : ({ side: "ask", giveAmount: size, parBps, expiresAt, summary: `Offer ${show(size, locked)} at ${fmtRatio(parBps / 10_000)}` } as PlaceIntent),
      };
    }

    // a bid escrows public shares; the program stores its price the other way up
    const parBps = Math.round(10_000 / p);
    const stored = 10_000 / parBps;
    const give = rawAmount((uiAmount(size, locked) * stored).toFixed(share.decimals), share);
    if (give === null || give <= 0n || parBps <= 0) return { error: "That price and amount do not fit the program's arithmetic.", lines: [], intent: null };
    const receive = due(give, parBps, share, locked);
    if (receive === null) return { error: "That price and amount do not fit the program's arithmetic.", lines: [], intent: null };
    const short = balances && balances.share < give ? `This wallet holds ${show(balances.share, share)} ${ticker}.` : null;
    return {
      error: short,
      lines: [
        { label: "Leaves your wallet for the vault", value: `${show(give, share)} ${ticker}` },
        { label: "If all of it is filled, you receive", value: show(receive, locked), strong: true },
        { label: "Price the program stores", value: fmtRatio(stored, 4) },
        ...(feePct > 0 ? [{ label: `Whoever fills it sends ${fmtPct(grossUpPct, 4)} more, for the transfer fee`, value: show(grossFor(receive, locked.transferFee) ?? receive, locked) }] : []),
        { label: "If you cancel instead, you get back", value: `${show(give, share)} ${ticker}` },
        ...(rent ? [{ label: "Rent held while it is open, returned when it closes", value: sol(rent.order + rent.shareVault) }] : []),
      ],
      intent: short ? null : ({ side: "bid", giveAmount: give, parBps, expiresAt, summary: `Bid for ${show(receive, locked)} at ${fmtRatio(stored)}` } as PlaceIntent),
    };
    // sol() and the three percentages are fixed by feePct
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, picked, pickedIsOwn, take, amount, price, locked, share, balances, pool, feePct, ticker, rent, unread]);

  const press = () => {
    if (!calc.intent) return;
    if ("order" in calc.intent) return onFill(calc.intent);
    const days = Number(expiry);
    const now = chainTime ?? Math.floor(Date.now() / 1000);
    onPlace({ ...calc.intent, expiresAt: days > 0 ? BigInt(now + days * 86_400) : 0n });
  };
  const disabled = busy || blocked !== null || !calc.intent;
  const action = mode === "sell" ? "Place the offer" : mode === "bid" ? "Place the bid" : picked?.side === "bid" ? "Sell into the bid" : "Fill the offer";

  return (
    <form
      className={`${ui.sheet} ${styles.ticket}`}
      onSubmit={(e) => {
        e.preventDefault();
        press();
      }}
      aria-label="Order ticket"
    >
      <Segmented
        label="What to do"
        value={mode}
        onChange={onMode}
        options={[
          { value: "sell", label: "Offer the token" },
          { value: "bid", label: "Bid for it" },
          { value: "fill", label: "Fill an order" },
        ]}
        size="sm"
      />

      {mode === "fill" ? (
        <div className={styles.fields}>
          {picked ? (
            <>
              <p className={styles.pickedLine}>
                {picked.side === "ask" ? "An offer of" : "A bid for"} <span className="mono">{fmtNum(picked.shareEq, 4).replace(/\.?0+$/, "")}</span> at{" "}
                <span className="mono">{fmtRatio(picked.price)}</span>
              </p>
              <div className={ui.field}>
                <label htmlFor={`${ids}-take`}>{picked.side === "ask" ? "Share-equivalents to take" : "Share-equivalents to sell into it"}</label>
                <input
                  id={`${ids}-take`}
                  className={`${ui.input} mono`}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={`all ${fmtNum(picked.shareEq, 4).replace(/\.?0+$/, "")}`}
                  value={take}
                  onChange={(e) => setTake(e.target.value)}
                />
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <div className={styles.fields}>
          <div className={ui.field}>
            <label htmlFor={`${ids}-amount`}>{mode === "sell" ? `Amount to offer, in ${lockedSym}` : `Amount wanted, in ${lockedSym}`}</label>
            <input
              id={`${ids}-amount`}
              className={`${ui.input} mono`}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div className={ui.field}>
            <label htmlFor={`${ids}-price`}>
              Price, in {ticker} per share-equivalent. <span className="mono">1.000</span> is par.
            </label>
            <input
              id={`${ids}-price`}
              className={`${ui.input} mono`}
              inputMode="decimal"
              autoComplete="off"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
            <p className={styles.presets}>
              {pool !== null ? (
                <button type="button" onClick={() => setPrice(pool.toFixed(3))}>
                  the pool, {fmtRatio(pool)}
                </button>
              ) : null}
              {mark !== null ? (
                <button type="button" onClick={() => setPrice((1 - mark / 100).toFixed(3))}>
                  the issuer&apos;s mark, {fmtRatio(1 - mark / 100)}
                </button>
              ) : null}
              <button type="button" onClick={() => setPrice("0.950")}>
                par less cost, 0.950
              </button>
            </p>
          </div>
          <div className={ui.field}>
            <span id={`${ids}-exp`}>Stays open</span>
            <Segmented label="Stays open" size="sm" value={expiry} onChange={setExpiry} options={EXPIRY} />
          </div>
        </div>
      )}

      {calc.lines.length > 0 ? (
        <dl className={styles.readout}>
          {calc.lines.map((l) => (
            <Leader key={l.label} label={l.label} strong={l.strong}>
              <span className="mono">{l.value}</span>
            </Leader>
          ))}
        </dl>
      ) : !locked && !unread ? (
        <dl className={`${styles.readout} ${styles.readoutHold}`} aria-hidden="true">
          {HOLD.map(([label, value]) => (
            <Leader key={label} label={label}>
              <span className="mono">{value}</span>
            </Leader>
          ))}
        </dl>
      ) : null}

      <p className={styles.ticketMsg} role="status">
        {calc.error ?? blocked ?? "The multiplier and the fee are read from the mint again when the order is filled."}
      </p>
      <button type="submit" className={`${ui.btn} ${ui.btnPrimary} ${styles.submit}`} disabled={disabled}>
        {busy ? "Working" : action}
      </button>
      <p className={styles.signNote}>
        Signs on <strong>{where}</strong>. The program is unaudited{feePct > 0 ? `, and the issuer takes ${fmtPct(feePct, 0)} of every transfer of the locked token` : ""}.
      </p>
    </form>
  );
}
