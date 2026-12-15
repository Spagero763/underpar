import type { CompanyKey, Source } from "@underpar/core/types";
import { Section } from "@/components/Section";
import { Carry } from "@/components/sections/Carry";
import type { HedgedRecord } from "@/components/sections/CarryRecord";
import type { HolderCount } from "@/components/sections/HolderWays";
import { Hero } from "@/components/sections/Hero";
import { Ledger, type PlanTrack } from "@/components/sections/Ledger";
import { Listings } from "@/components/sections/Listings";
import { ParOrders } from "@/components/sections/ParOrders";
import { Proof } from "@/components/sections/Proof";
import { WalletCheck } from "@/components/sections/WalletCheck";
import { Wrappers } from "@/components/sections/Wrappers";
import { ratioSeries, type RatioSeries } from "@/lib/series";
import { storyData, type StoryData } from "@/lib/story";
import { every } from "@/lib/windows";
import { deskState, mechanismExample } from "@/server/chain";
import {
  snapshotExtras,
  snapshotHedge,
  snapshotLedger,
  snapshotMeta,
  snapshotPlan,
  snapshotRefusal,
  snapshotReplays,
  snapshotWrappers,
  WINDOW,
} from "@/server/data";
import { COMPUTE_LIMIT, COMPUTE_UNITS, programBytes, testCounts } from "@/server/proof";

export default function Home() {
  const replays = snapshotReplays();
  const ledger = snapshotLedger();
  const rowOf = (c: CompanyKey) => ledger.data.rows.find((r) => r.company === c)!;

  const series: Record<CompanyKey, RatioSeries> = {
    anthropic: ratioSeries(replays.anthropic),
    spacex: ratioSeries(replays.spacex),
  };
  const seriesSources: Record<CompanyKey, Source[]> = {
    anthropic: replays.anthropic.sources,
    spacex: replays.spacex.sources,
  };
  const story: Record<CompanyKey, StoryData> = {
    anthropic: storyData(replays.anthropic, rowOf("anthropic").pair, rowOf("anthropic").issuer),
    spacex: storyData(replays.spacex, rowOf("spacex").pair, rowOf("spacex").issuer),
  };

  const extras = snapshotExtras();
  const trackOf = (c: CompanyKey): PlanTrack => {
    const { track, trackSummary, inForceSince, stepSpacingDays, sources } = snapshotPlan(c);
    return { track, trackSummary, inForceSince, stepSpacingDays, sources };
  };

  const recordOf = (c: CompanyKey): HedgedRecord => {
    const r = replays[c];
    const range = r.hedgedRange ?? { minPts: 0, medianPts: 0, maxPts: 0, starts: 0 };
    return {
      name: rowOf(c).pair.locked.name,
      starts: r.hedgedByStart.map((h) => ({ from: h.from, pts: h.hedgedPts })),
      end: r.hedgedByStart[0]?.to ?? r.fetchedAt.slice(0, 10),
      minPts: range.minPts,
      medianPts: range.medianPts,
      maxPts: range.maxPts,
      ahead: r.hedgedByStart.filter((h) => h.hedgedPts > 0).length,
      sources: r.sources,
    };
  };
  const holdersOf = (c: CompanyKey): HolderCount => {
    const h = extras.holders[c];
    const over = (usd: number) => h.ownersByUsd.find((o) => o.minUsd === usd)?.owners ?? 0;
    return { name: rowOf(c).pair.locked.name, withBalance: h.ownersWithBalance, over100: over(100), over1000: over(1000), source: h.source };
  };

  const desk = deskState();

  return (
    <>
      <Hero series={series} seriesSources={seriesSources} />

      <Section
        id="listings"
        no="02"
        title={
          <>
            The two <em>listings</em>
          </>
        }
        lede={
          <p>
            When a company lists, its pre-IPO token does not jump to the share price. Twice now it has fallen under it and
            stayed there for months, because the shares behind the token are locked. One chart, eight frames: keep scrolling.
          </p>
        }
      >
        <Listings data={story} />
      </Section>

      <Section
        id="ledger"
        no="03"
        title={
          <>
            The <em>ledger</em>
          </>
        }
        lede={
          <p>
            One live entry per locked token: what a sale fetches now, how that moves with size, when the backing unlocks, and
            what the issuer can still do to the token, read from the mint itself.
          </p>
        }
      >
        <Ledger
          tracks={{ anthropic: trackOf("anthropic"), spacex: trackOf("spacex") }}
          windows={{ quotes: WINDOW.ladders, base: WINDOW.ledgerBase }}
        />
      </Section>

      <Section
        id="carry"
        no="04"
        title={
          <>
            The <em>carry</em>
          </>
        }
        lede={
          <p>
            Buying under par and waiting is a trade with three plain endings: the issuer converts on its plan, the token ends
            where the last listing stands six months in, or nothing moves. Pick a size and see each one after every cost.
          </p>
        }
      >
        <Carry hedge={snapshotHedge()} records={{ anthropic: recordOf("anthropic"), spacex: recordOf("spacex") }} holders={{ anthropic: holdersOf("anthropic"), spacex: holdersOf("spacex") }} venueWindow={every(WINDOW.hedge)} />
      </Section>

      <Section
        id="orders"
        no="05"
        title={
          <>
            <em>Par</em> orders
          </>
        }
        lede={
          <p>
            A holder who will not sell at today&apos;s price has nowhere to leave an order. The largest router on Solana turns
            these mints down, and a dollar price would be the wrong thing to quote anyway: what matters is the fraction of
            par.
          </p>
        }
      >
        <ParOrders
          refusal={snapshotRefusal()}
          examples={{ anthropic: mechanismExample(rowOf("anthropic")), spacex: mechanismExample(rowOf("spacex")) }}
          desk={desk}
        />
      </Section>

      <Section
        id="wallet"
        no="06"
        title={
          <>
            Wallet <em>check</em>
          </>
        }
        lede={
          <p>
            Paste any address. If it holds a locked token, this shows what a sale gets today beside what the same tokens are
            worth at par, and the distance between the two in dollars.
          </p>
        }
      >
        <WalletCheck poolAddress={rowOf("anthropic").pair.conversionPool.address} poolName="Anthropic conversion pool" />
      </Section>

      <Section
        id="next"
        no="07"
        title={
          <>
            The <em>next</em> listing
          </>
        }
        lede={
          <p>
            OpenAI has not listed. Five tokens already claim to carry its shares, and they do not agree with each other. When
            it lists, each of them gets a par line of its own.
          </p>
        }
      >
        <Wrappers initial={snapshotWrappers()} />
      </Section>

      <Section
        id="proof"
        no="08"
        title={
          <>
            Proof and <em>limits</em>
          </>
        }
        lede={<p>What was tested, what it runs on, where every number comes from, and the things this page cannot promise.</p>}
      >
        <Proof
          tests={testCounts()}
          units={COMPUTE_UNITS}
          unitLimit={COMPUTE_LIMIT}
          bytes={programBytes()}
          desk={desk}
          ledger={ledger.data}
          meta={snapshotMeta()}
          quotes={snapshotPlan("anthropic").quotes}
        />
      </Section>
    </>
  );
}
