import { afterEach, describe, expect, it, vi } from 'vitest';
import { coingeckoConfig } from '../src/clients/coingecko';
import { base58, parseClmmPool, spotRatioOfPar } from '../src/clients/raydium';
import { looksLikeAddress, mintTermsFromParsed, TOKEN_2022, type ParsedMintInfo } from '../src/clients/solana';
import { prettyJson } from '../src/dev/format';
import { fetchJson, HttpError } from '../src/http';
import { issuerPowers } from '../src/ledger';
import { ISSUER_AUTHORITY, MINTS } from '../src/registry';
import { scheduleFromResponse } from '../src/clients/issuer';
import fixture from './fixtures/mint-anthropic-prestocks.json';

describe('CoinGecko host and header', () => {
  it('uses the public host and GeckoTerminal with no key', () => {
    const c = coingeckoConfig({});
    expect(c).toMatchObject({ base: 'https://api.coingecko.com/api/v3', onchainBase: 'https://api.geckoterminal.com/api/v2', keyed: false, plan: 'keyless' });
    expect(c.headers).toEqual({});
  });

  it('sends a Demo key in its own header to the public host', () => {
    const c = coingeckoConfig({ COINGECKO_API_KEY: ' abc ' });
    expect(c.base).toBe('https://api.coingecko.com/api/v3');
    expect(c.onchainBase).toBe('https://api.coingecko.com/api/v3/onchain');
    expect(c.headers).toEqual({ 'x-cg-demo-api-key': 'abc' });
    expect(c.plan).toBe('demo');
  });

  it('switches host and header for a Pro key', () => {
    const c = coingeckoConfig({ COINGECKO_API_KEY: 'abc', COINGECKO_API_PLAN: 'Pro' });
    expect(c.base).toBe('https://pro-api.coingecko.com/api/v3');
    expect(c.headers).toEqual({ 'x-cg-pro-api-key': 'abc' });
  });
});

describe('mint terms from the real Anthropic PreStocks mint account', () => {
  const info = (fixture as unknown as { result: { value: { owner: string; data: { parsed: { info: ParsedMintInfo } } } } }).result.value;
  const at = (epoch: number, unixSeconds: number) => ({ epoch, unixSeconds, slot: 481272351, sources: [] });
  const terms = mintTermsFromParsed(MINTS.anthropicLocked, info.owner, info.data.parsed.info, at(1114, 1797222585));

  it('reads the fee tier and multiplier in force', () => {
    expect(info.owner).toBe(TOKEN_2022);
    expect(terms.program).toBe('token-2022');
    expect(terms.decimals).toBe(9);
    expect(terms.transferFeeBpsNow).toBe(100);
    expect(terms.olderFee).toMatchObject({ epoch: 1048, bps: 500 });
    expect(terms.newerFee).toMatchObject({ epoch: 1050, bps: 100, maximumFeeRaw: '18446744073709551615' });
    expect(terms.multiplierNow).toBe(10);
    expect(terms.newMultiplierEffectiveAt).toBe(1793851320);
    expect(terms.supplyShareEq).toBeCloseTo((Number(terms.supplyRaw) / 1e9) * 10, 4);
  });

  it('reads the older tier and multiplier before they changed', () => {
    const early = mintTermsFromParsed(MINTS.anthropicLocked, info.owner, info.data.parsed.info, at(1049, 1793851319));
    expect(early.transferFeeBpsNow).toBe(500);
    expect(early.multiplierNow).toBe(1);
  });

  it('shows one key holding every power', () => {
    expect(terms.pausable).toBe(true);
    expect(terms.paused).toBe(false);
    expect(terms.transferHookProgram).toBeNull();
    expect(terms.permanentDelegate).toBe(ISSUER_AUTHORITY);
    expect(issuerPowers(terms)).toEqual({
      canPause: true,
      canFreeze: true,
      canSeize: true,
      canChangeFee: true,
      canMint: true,
      canChangeMultiplier: true,
      singleAuthority: ISSUER_AUTHORITY,
    });
  });
});

describe('pool account', () => {
  const data = new Uint8Array(300);
  data.fill(7, 73, 105);
  data.fill(9, 105, 137);
  data[233] = 9;
  data[234] = 6;
  const price = 0.0041947;
  let sqrt = BigInt(Math.round(Math.sqrt(price) * 2 ** 32)) << 32n;
  for (let i = 0; i < 16; i++) {
    data[253 + i] = Number(sqrt & 0xffn);
    sqrt >>= 8n;
  }
  const pool = parseClmmPool(data);

  it('decodes mints, decimals and price', () => {
    expect(pool.decimals0).toBe(9);
    expect(pool.decimals1).toBe(6);
    expect(pool.mint0).toBe(base58(new Uint8Array(32).fill(7)));
    expect(pool.rawPrice1Per0).toBeCloseTo(price, 9);
  });

  it('turns the raw price into public shares per share-equivalent either way round', () => {
    const locked = { mint: pool.mint0, decimals: 9, multiplier: 5 };
    const pub = { mint: pool.mint1, decimals: 6, multiplier: 1 };
    expect(spotRatioOfPar(pool, locked, pub)).toBeCloseTo(price * 200, 6);
    const flipped = { mint0: pool.mint1, mint1: pool.mint0, rawPrice1Per0: 1 / price };
    expect(spotRatioOfPar(flipped, locked, pub)).toBeCloseTo(price * 200, 6);
    expect(() => spotRatioOfPar(pool, { ...locked, mint: 'other' }, pub)).toThrow();
  });

  it('encodes addresses', () => {
    expect(base58(new Uint8Array(32))).toBe('1'.repeat(32));
    expect(base58(new Uint8Array([0, 1]))).toBe('12');
    expect(looksLikeAddress(MINTS.ant)).toBe(true);
    expect(looksLikeAddress('0x64aB0000000000000000000000000000000000De')).toBe(false);
    expect(looksLikeAddress('hello')).toBe(false);
  });
});

describe('issuer plan response', () => {
  const source = { label: 'x', url: 'https://prestocks.com/api/postipo/spacex', fetchedAt: '2026-12-14T04:39:00.000Z' };
  const json = {
    steps: [{ date: '2027-02-19', target: 0 }, { date: '2026-12-14', target: 14.6 }, { date: '2026-12-18', target: 12.1 }, { date: 'soon', target: 3 }],
    poolRatio: 0.8389,
    current: { sharePrice: 144.1, tokenPrice: 120.9, impliedDiscount: 11.95 },
  };

  it('sorts the steps, drops malformed ones and finds the one in force', () => {
    const s = scheduleFromResponse('spacex', json, 5, source, Date.parse('2026-12-14T05:00:00Z'));
    expect(s.steps.map((x) => x.date)).toEqual(['2026-12-14', '2026-12-18', '2027-02-19']);
    expect(s.markDiscountNowPct).toBe(14.6);
    expect(s.zeroDate).toBe('2027-02-19');
    expect(scheduleFromResponse('spacex', json, 5, source, Date.parse('2026-12-20T00:00:00Z')).markDiscountNowPct).toBe(12.1);
  });

  it('refuses a response with no usable step', () => {
    expect(() => scheduleFromResponse('spacex', { steps: [], poolRatio: null, current: null }, 5, source, Date.now())).toThrow();
  });
});

describe('http layer', () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it('reuses a response inside its window and records where it came from', async () => {
    const f = vi.fn(async () => reply(200, { ok: 1 }));
    vi.stubGlobal('fetch', f);
    const a = await fetchJson<{ ok: number }>('https://example.org/a', { label: 'a', ttlMs: 60_000, headers: { 'x-cg-demo-api-key': 'secret' } });
    const b = await fetchJson<{ ok: number }>('https://example.org/a', { label: 'a', ttlMs: 60_000 });
    expect(f).toHaveBeenCalledTimes(1);
    expect(a.cached).toBe(false);
    expect(b.cached).toBe(true);
    expect(a.source.url).toBe('https://example.org/a');
    expect(JSON.stringify(a.source)).not.toContain('secret');
  });

  it('treats a listed error status as an answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(500, { error: 'has transfer fee', code: 2 })));
    const r = await fetchJson<{ error: string }>('https://example.org/b', { label: 'b', method: 'POST', body: { x: 1 }, acceptStatus: [500] });
    expect(r.status).toBe(500);
    expect(r.json.error).toBe('has transfer fee');
    expect(r.source).toMatchObject({ method: 'POST', body: '{"x":1}' });
  });

  it('throws on any other failure without retrying by default', async () => {
    const f = vi.fn(async () => reply(404, { error: 'no' }));
    vi.stubGlobal('fetch', f);
    await expect(fetchJson('https://example.org/c', { label: 'c' })).rejects.toBeInstanceOf(HttpError);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('snapshot formatting', () => {
  it('round-trips values, long strings included', () => {
    const value = { a: 'x'.repeat(400), b: [1, 2, 3], c: [{ k: 'v', n: null }], d: {}, e: [] };
    expect(JSON.parse(prettyJson(value))).toEqual(value);
    expect(prettyJson({ p: [1, 2], q: { a: 1 } })).toBe('{\n  "p": [1, 2],\n  "q": { "a": 1 }\n}\n');
  });
});
