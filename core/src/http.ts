import type { Attribution, Source } from './types';

export interface FetchOpts {
  label: string;
  attribution?: Attribution;
  method?: 'GET' | 'POST';
  body?: unknown;
  headers?: Record<string, string>;
  /** how long a response may be reused from memory, ms */
  ttlMs?: number;
  tries?: number;
  timeoutMs?: number;
  /** non-2xx statuses that are an answer, not a failure */
  acceptStatus?: number[];
}

export interface Fetched<T> {
  json: T;
  status: number;
  source: Source;
  cached: boolean;
}

export interface CacheEntry {
  url: string;
  method: 'GET' | 'POST';
  body: string | null;
  fetchedAt: string;
  status: number;
  json: unknown;
}

export interface CacheBackend {
  get(key: string): Promise<CacheEntry | null>;
  set(key: string, entry: CacheEntry): Promise<void>;
  /** last call time for a host, shared between processes */
  lastCall?(host: string): Promise<number>;
  markCall?(host: string, at: number): Promise<void>;
}

interface Config {
  /** minimum gap between calls per host, ms */
  gaps: Record<string, number>;
  tries: number;
  timeoutMs: number;
  backend: CacheBackend | null;
  /** with a backend set, never go to the network for a URL it already holds */
  backendFirst: boolean | ((url: string) => boolean);
  log: ((line: string) => void) | null;
}

const config: Config = {
  gaps: {},
  tries: 1,
  timeoutMs: 8000,
  backend: null,
  backendFirst: false,
  log: null,
};

export function configureHttp(patch: Partial<Config>): void {
  Object.assign(config, patch);
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly bodyText: string,
  ) {
    super(`HTTP ${status} from ${new URL(url).host}`);
  }
}

const memory = new Map<string, { at: number; entry: CacheEntry }>();
const lastByHost = new Map<string, number>();
const chains = new Map<string, Promise<void>>();

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function cacheKey(method: string, url: string, body: string | null): string {
  return `${method} ${url}${body ? ' ' + body : ''}`;
}

async function pace(host: string): Promise<void> {
  const gap = config.gaps[host];
  if (!gap) return;
  const prev = chains.get(host) ?? Promise.resolve();
  let release!: () => void;
  chains.set(host, new Promise<void>((r) => (release = r)));
  await prev;
  try {
    const shared = (await config.backend?.lastCall?.(host)) ?? 0;
    const last = Math.max(shared, lastByHost.get(host) ?? 0);
    const wait = last + gap - Date.now();
    if (wait > 0) await sleep(wait);
    const now = Date.now();
    lastByHost.set(host, now);
    await config.backend?.markCall?.(host, now);
  } finally {
    release();
  }
}

function toSource(entry: CacheEntry, opts: FetchOpts): Source {
  const s: Source = { label: opts.label, url: entry.url, fetchedAt: entry.fetchedAt };
  if (opts.attribution) s.attribution = opts.attribution;
  if (entry.method === 'POST') {
    s.method = 'POST';
    if (entry.body) s.body = entry.body;
  }
  return s;
}

export async function fetchJson<T>(url: string, opts: FetchOpts): Promise<Fetched<T>> {
  const method = opts.method ?? 'GET';
  const body = opts.body === undefined ? null : JSON.stringify(opts.body);
  const key = cacheKey(method, url, body);
  const accept = opts.acceptStatus ?? [];

  const hit = memory.get(key);
  if (hit && opts.ttlMs && Date.now() - hit.at < opts.ttlMs) {
    return { json: hit.entry.json as T, status: hit.entry.status, source: toSource(hit.entry, opts), cached: true };
  }
  const reuse = typeof config.backendFirst === 'function' ? config.backendFirst(url) : config.backendFirst;
  if (config.backend && reuse) {
    const stored = await config.backend.get(key);
    if (stored) {
      return { json: stored.json as T, status: stored.status, source: toSource(stored, opts), cached: true };
    }
  }

  const host = new URL(url).host;
  const tries = opts.tries ?? config.tries;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    await pace(host);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? config.timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        headers: {
          accept: 'application/json',
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...opts.headers,
        },
        body: body ?? undefined,
        signal: ctl.signal,
        cache: 'no-store',
      });
      const text = await res.text();
      config.log?.(`${new Date().toISOString()} ${res.status} ${text.length} ${method} ${url}`);
      if (res.ok || accept.includes(res.status)) {
        const entry: CacheEntry = {
          url,
          method,
          body,
          fetchedAt: new Date().toISOString(),
          status: res.status,
          json: JSON.parse(text),
        };
        memory.set(key, { at: Date.now(), entry });
        if (config.backend) await config.backend.set(key, entry);
        return { json: entry.json as T, status: res.status, source: toSource(entry, opts), cached: false };
      }
      lastError = new HttpError(res.status, url, text.slice(0, 400));
      if (res.status !== 429 && res.status < 500) break;
      if (attempt + 1 < tries) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 + 500 : 30000 + 20000 * attempt);
      }
    } catch (err) {
      lastError = err;
      if (attempt + 1 < tries) await sleep(3000 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`request failed: ${url}`);
}
