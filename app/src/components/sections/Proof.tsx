import type { IssuerQuote, Ledger, SnapshotMeta } from "@underpar/core/types";
import type { DeskState } from "@/lib/desk-types";
import type { TestCount } from "@/server/proof";
import { Addr } from "@/components/ui/Addr";
import { SourceLine } from "@/components/ui/SourceLine";
import { clusterName } from "@/lib/explorer";
import { fmtDate, fmtDateTime, fmtInt, fmtPct } from "@/lib/format";
import { Headlines } from "./Headlines";
import styles from "./Proof.module.css";

interface Props {
  tests: TestCount[];
  units: { label: string; units: number }[];
  unitLimit: number;
  bytes: number | null;
  desk: DeskState;
  ledger: Ledger;
  meta: SnapshotMeta;
  quotes: IssuerQuote[];
}

export function Proof({ tests, units, unitLimit, bytes, desk, ledger, meta, quotes }: Props) {
  const anthropic = ledger.rows.find((r) => r.company === "anthropic") ?? ledger.rows[0]!;
  const powers = anthropic.issuerPowers;
  const cost = anthropic.pair.conversion.conversionCostPct;
  const deadline = anthropic.pair.conversion.conversionDeadline;
  const quote = (key: string) => quotes.find((q) => q.key === key && q.verified) ?? null;
  const costQuote = quote("cost");
  const changeQuote = quote("canChange");
  const maxUnits = Math.max(...units.map((u) => u.units));

  const limits: { head: string; body: React.ReactNode }[] = [
    {
      head: "The issuer can reach into any account.",
      body: (
        <>
          The mint lets one key pause every transfer, freeze an account, and move tokens out of any account, the vaults of this
          program included.{" "}
          {powers.singleAuthority ? (
            <>
              That key is <Addr value={powers.singleAuthority} label="Issuer authority" />.
            </>
          ) : null}{" "}
          Nothing built on the token can take those powers away.
        </>
      ),
    },
    {
      head: `Par, for a holder, is ${cost === null ? "less than 1.00" : (1 - cost / 100).toFixed(2)}.`,
      body: (
        <>
          The issuer converts one for one before fees{cost === null ? "" : `, and states a cost of ${fmtPct(cost, 0)} on top`}.
          {costQuote ? (
            <q className={styles.quote} cite={costQuote.source.url}>
              {costQuote.text}
            </q>
          ) : null}
        </>
      ),
    },
    {
      head: "The plan belongs to the issuer, and it can change.",
      body: (
        <>
          Every date past today is the issuer&apos;s estimate, read from its own page on {fmtDate(anthropic.issuer?.source.fetchedAt ?? meta.builtAt)}.
          {deadline ? ` After ${fmtDate(deadline)} it no longer promises one-for-one liquidity for ${anthropic.pair.companyName}.` : ""}
          {changeQuote ? (
            <q className={styles.quote} cite={changeQuote.source.url}>
              {changeQuote.text}
            </q>
          ) : null}
        </>
      ),
    },
    {
      head: "The gap is measured against a token, not the exchange.",
      body: (
        <>
          Par here is the public share token on Solana ({ledger.rows.map((r) => r.pair.ticker).join(", ")}), the thing the
          conversion pool pays out. It tracks the listed share closely and is not the listed share.
        </>
      ),
    },
    {
      head: "Daily history is one reading a day.",
      body: (
        <>
          Each daily point is the price at 00:00 UTC. The first point of each listing was read before that day&apos;s session
          opened, so the fall on listing day sits between the first point and the second.
        </>
      ),
    },
    {
      head: "A hedge is a second position with its own ways to fail.",
      body: (
        <>
          The short sits on another venue, pays or earns funding that moves every hour, and can be liquidated if the share
          rises far enough. The three endings in the carry section assume it survives to the end.
        </>
      ),
    },
    {
      head: "Quotes stop at $10,000.",
      body: <>Prices are read for sizes from one share-equivalent up to $10,000. A larger sale moves the pool further than anything shown here.</>,
    },
    {
      head: "A par order waits for someone else.",
      body: (
        <>
          Nobody has to fill it, and it can rest until the maker cancels. The program has had no outside audit.{" "}
          {desk.deployed ? null : "It is not on a public cluster yet."}
        </>
      ),
    },
  ];

  return (
    <div className={styles.proof}>
      <div className={styles.cols}>
        <section className={styles.block} aria-labelledby="proof-tests">
          <h3 id="proof-tests" className="display">
            Tests
          </h3>
          {tests.length > 0 ? (
            <ul className={styles.tests}>
              {tests.map((t) => (
                <li key={t.suite}>
                  <span className={`display ${styles.testCount}`}>{fmtInt(t.count)}</span>
                  <span>
                    <strong>{t.suite}.</strong> {t.what}.<code className="mono">{t.command}</code>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.note}>The test files were not readable when this page was built, so no count is shown.</p>
          )}
          <p className={styles.note}>Counted from the test files when this page was built. Run them yourself with the command under each.</p>
        </section>

        <section className={styles.block} aria-labelledby="proof-program">
          <h3 id="proof-program" className="display">
            The program
          </h3>
          <p className={styles.programLine}>
            {desk.deployed && desk.programId ? (
              <>
                <Addr value={desk.programId} cluster={desk.cluster} label="Program" /> on {clusterName(desk.cluster)}.
              </>
            ) : (
              "No public address yet. It runs today on a local copy of mainnet with the real mints."
            )}
            {bytes ? (
              <>
                {" "}
                <span className="mono">{fmtInt(bytes)}</span> bytes. Three instructions: place, fill, cancel.
              </>
            ) : (
              " Three instructions: place, fill, cancel."
            )}
          </p>
          <table className={styles.units}>
            <caption>
              Compute units per instruction, measured on the real mints. A transaction is allowed{" "}
              <span className="mono">{fmtInt(unitLimit)}</span> by default.
            </caption>
            <tbody>
              {units.map((u) => (
                <tr key={u.label}>
                  <th scope="row">{u.label}</th>
                  <td>
                    <span className={styles.unitBar} style={{ width: `${(u.units / maxUnits) * 100}%` }} />
                  </td>
                  <td className="mono">{fmtInt(u.units)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className={styles.limitsBlock} aria-labelledby="proof-limits">
        <h3 id="proof-limits" className="display">
          Limits
        </h3>
        <ol className={styles.limits}>
          {limits.map((l, i) => (
            <li key={l.head}>
              <span className={`display ${styles.limitNo}`} aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <h4>{l.head}</h4>
                <p>{l.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <SourceLine
          sources={[...anthropic.locked.sources, ...anthropic.pair.conversion.sources, ...(costQuote ? [costQuote.source] : [])]}
          own="The numbered sentences are ours; quoted words are the issuer's."
        />
      </section>

      <section className={styles.block} aria-labelledby="proof-sources">
        <h3 id="proof-sources" className="display">
          Every figure, and the call behind it
        </h3>
        <Headlines headlines={meta.headlines} />
        <p className={styles.note}>
          Saved reading built {fmtDateTime(meta.builtAt)}, Solana epoch <span className="mono">{meta.epoch}</span>. Live figures
          elsewhere on the page replace it as they arrive.
        </p>
        <SourceLine sources={meta.headlines.flatMap((h) => h.sources)} own="Medians, gaps and counts are our arithmetic on those responses." />
      </section>
    </div>
  );
}
