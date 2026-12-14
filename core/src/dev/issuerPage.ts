import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CompanyKey, IssuerQuote } from '../types';

interface QuoteSpec {
  key: string;
  question: string;
  text: string;
  /** literal pieces of the answer as they sit in the page script, where names and dates are spliced in between */
  pieces: string[];
}

const NAME: Record<CompanyKey, string> = { anthropic: 'Anthropic', spacex: 'SpaceX' };
const TICKER: Record<CompanyKey, string> = { anthropic: 'ANT', spacex: 'SPCX' };

function specs(company: CompanyKey): QuoteSpec[] {
  const name = NAME[company];
  const ticker = TICKER[company];
  const whole = (key: string, question: string, text: string): QuoteSpec => ({ key, question, text, pieces: [text] });
  const common: QuoteSpec[] = [
    whole(
      'cost',
      'Do the discounts on the chart include fees?',
      'No. The percentages are before fees. Converting costs 5% on top of the discount, inclusive of the transfer fee and pool fee. The prices in brackets already include that cost.',
    ),
    {
      key: 'convert',
      question: 'How do I convert?',
      text: `Simply sell ${name} PreStocks tokens into ${ticker} (the public stock token), or any other token, before the conversion deadline. No KYC required.`,
      pieces: ['Simply sell ', ' PreStocks tokens into', '(the public stock token), or any other token, before the conversion deadline. No KYC required.'],
    },
    {
      key: 'markDiscount',
      question: 'What is the mark discount?',
      text: `The discount to the ${name} stock price at which official conversion liquidity is provided.`,
      pieces: ['The discount to the ', ' at which official conversion liquidity is provided.'],
    },
    {
      key: 'aboveOrBelowMark',
      question: `Can ${name} PreStocks trade above the mark discount price?`,
      text: `Yes. Buyers may pay a higher price to frontrun an expected narrowing of the mark discount, or if they think the mark discount underprices ${name} PreStocks. Price can also trade below the mark discount price if all the conversion liquidity at the mark discount is exhausted.`,
      pieces: [
        'Yes. Buyers may pay a higher price to frontrun an expected narrowing of the mark discount, or if they think the mark discount underprices ',
        '. Price can also trade below the mark discount price if all the conversion liquidity at the mark discount is exhausted.',
      ],
    },
    whole(
      'stepDates',
      'Why does the mark discount change on the dates shown?',
      'The dates shown are not unlock dates. The mark discount is updated roughly every 3 weeks from the IPO. The onchain conversion liquidity ratio is updated around the same time. It is not reset more often than that. Between updates, the mark discount stays the same.',
    ),
    whole(
      'unlockVsDistribution',
      'How is an unlock date different from a distribution date?',
      "An unlock is not the day those shares can be offered as conversion liquidity. Unlocks are often grouped together by GPs before distribution, rather than distributed after each unlock. After that, there is a distribution delay, which is outside PreStocks' control.",
    ),
    {
      key: 'afterDeadline',
      question: 'What happens after the conversion deadline?',
      text: `After that, ${name} PreStocks do not expire, but 1:1 conversion liquidity into the public stock token (${ticker}) is no longer guaranteed, so a conversion may be at a discount above 0%, before fees.`,
      pieces: [
        ' PreStocks do not expire, but 1:1 conversion liquidity into the public stock token (',
        ') is no longer guaranteed, so a conversion may be at a discount above 0%, before fees.',
      ],
    },
  ];
  const parHead = [
    'Once the underlying shares are fully unlocked and received, conversion liquidity is provided at a 0% discount, which is 1:1 into the public stock token (',
    '), before fees.',
    ' is the public stock token issued by Sunrise. Liquidity at 1:1 is guaranteed until ',
    '. After the conversion deadline, the discount may be above 0%.',
  ];
  const canChange =
    'Yes. It is only an estimate and is subject to change. The mark discount can widen if distributions come later than expected, or it can narrow if distributions come earlier than expected.';
  if (company === 'spacex') {
    return [
      ...common,
      {
        key: 'parTerms',
        question: 'When do SpaceX PreStocks convert 1:1 into the public stock token?',
        text: 'Once the underlying shares are fully unlocked and received, conversion liquidity is provided at a 0% discount, which is 1:1 into the public stock token (SPCX), before fees. SPCX is the public stock token issued by Sunrise. Liquidity at 1:1 is guaranteed until 2 May 2027 UTC, three months after the last unlock on 2 February 2027. After the conversion deadline, the discount may be above 0%.',
        pieces: [...parHead, 'conversionDeadline:"2027-05-02"', 'three months after the last unlock on', '2 February 2027'],
      },
      {
        key: 'whyContinues',
        question: 'Why does the discount continue until February 2027?',
        text: 'About 67% of the backing is SpaceX shares, unlocking on 12 December 2026. About 33% was xAI shares, which automatically became SpaceX shares under a company-enforced lockup until 2 February 2027. The mark discount narrows as each part unlocks, so it continues past December.',
        pieces: [
          'About 67% of the backing is SpaceX shares, unlocking on 12 December 2026. About 33% was xAI shares, which automatically became SpaceX shares under a company-enforced lockup until',
          '2 February 2027',
          '. The mark discount narrows as each part unlocks, so it continues past December.',
        ],
      },
      whole('canChange', 'Can the mark discount change?', canChange),
    ];
  }
  const note = 'Part of the schedule depends on when Anthropic reports its full-year 2026 results, so it will also be updated once that date is announced.';
  return [
    ...common,
    {
      key: 'parTerms',
      question: 'When do Anthropic PreStocks convert 1:1 into the public stock token?',
      text: 'Once the underlying shares are fully unlocked and received, conversion liquidity is provided at a 0% discount, which is 1:1 into the public stock token (ANT), before fees. ANT is the public stock token issued by Sunrise. Liquidity at 1:1 is guaranteed until three months after the last unlock. That unlock is estimated at 17 May 2027, so the deadline is estimated at 17 August 2027 UTC and may be earlier. After the conversion deadline, the discount may be above 0%.',
      pieces: [
        ...parHead,
        'three months after the last unlock. That unlock is estimated at',
        '17 May 2027',
        ', so the deadline is estimated at',
        '17 August 2027',
        ' UTC and may be earlier',
      ],
    },
    {
      key: 'whyContinues',
      question: 'Why does the discount continue until 27 May 2027?',
      text: 'The Anthropic shares backing these PreStocks unlock in stages, and those unlocks are expected to be received in groups rather than after each unlock. Until a more specific split is known, the whole book is on that plan. The first 12% is expected on 15 January 2027. The rest is expected in groups of 14% on 12 February 2027, 22% on 1 March 2027, 19% on 29 March 2027, 19% on 26 April 2027, and 14% on 27 May 2027. The mark discount narrows as each group is received, so on this estimate it continues until 27 May 2027. An earlier last unlock would bring that forward.',
      pieces: [
        'The Anthropic shares backing these PreStocks unlock in stages, and those unlocks are expected to be received in groups rather than after each unlock. Until a more specific split is known, the whole book is on that plan. The first 12% is expected on',
        '15 January 2027',
        '. The rest is expected in groups of 14% on ',
        '12 February 2027',
        ', 22% on',
        '1 March 2027',
        ', 19% on',
        '29 March 2027',
        '26 April 2027',
        ', and 14% on',
        '27 May 2027',
        '. The mark discount narrows as each group is received, so on this estimate it continues until',
        '. An earlier last unlock would bring that forward.',
      ],
    },
    { key: 'canChange', question: 'Can the mark discount change?', text: `${canChange} ${note}`, pieces: [canChange, note] },
  ];
}

export interface PageReader {
  text(url: string, reuse: boolean): Promise<{ body: string; fetchedAt: string }>;
}

export function pageReader(dir: string, gapMs = 1500): PageReader {
  let last = 0;
  return {
    async text(url, reuse) {
      await mkdir(dir, { recursive: true });
      const file = join(dir, createHash('sha1').update(url).digest('hex').slice(0, 20) + '.json');
      if (reuse) {
        try {
          return JSON.parse(await readFile(file, 'utf8'));
        } catch {
          // not cached yet
        }
      }
      const wait = last + gapMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
      const res = await fetch(url, { headers: { accept: 'text/html,application/javascript,*/*' }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      const out = { body: await res.text(), fetchedAt: new Date().toISOString() };
      await writeFile(file, JSON.stringify(out));
      return out;
    },
  };
}

/**
 * Looks for each sentence in the scripts the issuer's company page loads. Nothing is executed: the scripts are searched as text.
 * A sentence that is no longer there comes back with verified false, so a reworded page is noticed at the next build.
 */
export async function verifyIssuerQuotes(company: CompanyKey, reader: PageReader, reuse: boolean): Promise<IssuerQuote[]> {
  const pageUrl = `https://prestocks.com/${company}`;
  const html = await reader.text(pageUrl, reuse);
  const paths = [...new Set(html.body.match(/\/_next\/static\/chunks\/[^"'\\ ]+?\.js/g) ?? [])];
  const scripts: { url: string; body: string; fetchedAt: string }[] = [];
  for (const p of paths) {
    const url = `https://prestocks.com${p}`;
    try {
      scripts.push({ url, ...(await reader.text(url, reuse)) });
    } catch {
      // a chunk that fails to load only matters if a sentence lived in it; that shows up as verified false
    }
  }
  return specs(company).map((q) => {
    const home = scripts.find((s) => s.body.includes(q.pieces[0]!));
    const verified = q.pieces.every((piece) => scripts.some((s) => s.body.includes(piece)));
    return {
      key: q.key,
      question: q.question,
      text: q.text,
      verified,
      source: {
        label: `PreStocks ${NAME[company]} page script, FAQ "${q.question}"`,
        url: home?.url ?? pageUrl,
        fetchedAt: home?.fetchedAt ?? html.fetchedAt,
        attribution: 'issuer',
      },
    };
  });
}
