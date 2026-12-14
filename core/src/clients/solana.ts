import { fetchJson } from '../http';
import type { MintTerms, Source, TransferFeeTier } from '../types';
import { feeBpsAtEpoch, multiplierAt, shareEqFromRaw } from '../math';

export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const TOKEN_LEGACY = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const DEFAULT_RPC = 'https://api.mainnet-beta.solana.com';

export function rpcUrl(): string {
  return process.env.SOLANA_RPC_URL?.trim() || DEFAULT_RPC;
}

/** A private RPC URL can carry a key in its path or query, so sources only ever name the host. */
function publicRpcLabel(url: string): string {
  return url === DEFAULT_RPC ? DEFAULT_RPC : `${new URL(url).origin}`;
}

interface RpcEnvelope<T> {
  result?: T;
  error?: { code: number; message: string };
}

export async function rpc<T>(method: string, params: unknown[], ttlMs: number): Promise<{ result: T; source: Source }> {
  const url = rpcUrl();
  const res = await fetchJson<RpcEnvelope<T>>(url, {
    label: `Solana RPC ${method}`,
    attribution: 'solana-rpc',
    method: 'POST',
    body: { jsonrpc: '2.0', id: 1, method, params },
    ttlMs,
  });
  if (res.json.error || res.json.result === undefined) {
    throw new Error(`RPC ${method}: ${res.json.error?.message ?? 'no result'}`);
  }
  return { result: res.json.result, source: { ...res.source, url: publicRpcLabel(url) } };
}

export interface ParsedExtension {
  extension: string;
  state: Record<string, unknown>;
}

export interface ParsedMintInfo {
  decimals: number;
  supply: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  extensions?: ParsedExtension[];
}

interface AccountValue<T> {
  data: { parsed: { info: T; type: string }; program: string } | [string, string];
  owner: string;
  lamports: number;
}

interface WithContext<T> {
  context: { slot: number };
  value: T;
}

export async function getEpoch(): Promise<{ epoch: number; source: Source }> {
  const { result, source } = await rpc<{ epoch: number }>('getEpochInfo', [], 10 * 60 * 1000);
  return { epoch: result.epoch, source };
}

const tier = (t: unknown): TransferFeeTier | null => {
  if (!t || typeof t !== 'object') return null;
  const o = t as { epoch: number; transferFeeBasisPoints: number; maximumFee: number | string };
  // JSON numbers lose the low digits of u64::MAX, which is how "no cap" is stored
  const max = Number(o.maximumFee) >= 2 ** 64 - 2048 ? '18446744073709551615' : String(o.maximumFee);
  return { epoch: o.epoch, bps: o.transferFeeBasisPoints, maximumFeeRaw: max };
};

export function mintTermsFromParsed(
  mint: string,
  owner: string,
  info: ParsedMintInfo,
  at: { epoch: number; unixSeconds: number; slot: number; sources: Source[] },
): MintTerms {
  const ext = new Map((info.extensions ?? []).map((e) => [e.extension, e.state]));
  const fee = ext.get('transferFeeConfig');
  const scaled = ext.get('scaledUiAmountConfig');
  const pausable = ext.get('pausableConfig');
  const older = tier(fee?.olderTransferFee);
  const newer = tier(fee?.newerTransferFee);
  const multiplier = scaled ? Number(scaled.multiplier) : 1;
  const newMultiplier = scaled ? Number(scaled.newMultiplier) : 1;
  const effectiveAt = scaled ? Number(scaled.newMultiplierEffectiveTimestamp) : 0;
  const multiplierNow = multiplierAt({ multiplier, newMultiplier, newMultiplierEffectiveAt: effectiveAt }, at.unixSeconds);
  return {
    mint,
    program: owner === TOKEN_2022 ? 'token-2022' : 'token',
    decimals: info.decimals,
    supplyRaw: info.supply,
    supplyShareEq: shareEqFromRaw(info.supply, info.decimals, multiplierNow),
    multiplierNow,
    multiplier,
    newMultiplier,
    newMultiplierEffectiveAt: effectiveAt,
    transferFeeBpsNow: feeBpsAtEpoch(older, newer, at.epoch),
    olderFee: older,
    newerFee: newer,
    epoch: at.epoch,
    pausable: Boolean(pausable),
    paused: Boolean(pausable?.paused),
    permanentDelegate: (ext.get('permanentDelegate')?.delegate as string | null | undefined) ?? null,
    freezeAuthority: info.freezeAuthority,
    mintAuthority: info.mintAuthority,
    transferFeeAuthority: (fee?.transferFeeConfigAuthority as string | null | undefined) ?? null,
    pauseAuthority: (pausable?.authority as string | null | undefined) ?? null,
    multiplierAuthority: (scaled?.authority as string | null | undefined) ?? null,
    transferHookProgram: (ext.get('transferHook')?.programId as string | null | undefined) ?? null,
    confidentialTransfer: ext.has('confidentialTransferMint'),
    readAt: new Date(at.unixSeconds * 1000).toISOString(),
    slot: at.slot,
    sources: at.sources,
  };
}

/** One getMultipleAccounts call for all mints plus one cached getEpochInfo. */
export async function readMints(mints: string[]): Promise<MintTerms[]> {
  const [{ epoch, source: epochSource }, accounts] = await Promise.all([
    getEpoch(),
    rpc<WithContext<(AccountValue<ParsedMintInfo> | null)[]>>(
      'getMultipleAccounts',
      [mints, { encoding: 'jsonParsed', commitment: 'confirmed' }],
      5 * 60 * 1000,
    ),
  ]);
  const unixSeconds = Math.floor(Date.parse(accounts.source.fetchedAt) / 1000);
  return mints.map((mint, i) => {
    const acc = accounts.result.value[i];
    if (!acc || Array.isArray(acc.data) || acc.data.parsed.type !== 'mint') {
      throw new Error(`not a parsed mint account: ${mint}`);
    }
    return mintTermsFromParsed(mint, acc.owner, acc.data.parsed.info, {
      epoch,
      unixSeconds,
      slot: accounts.result.context.slot,
      sources: [accounts.source, epochSource],
    });
  });
}

export interface ParsedTokenAccount {
  pubkey: string;
  mint: string;
  owner: string;
  amountRaw: string;
  frozen: boolean;
}

interface TokenAccountInfo {
  mint: string;
  owner: string;
  state: string;
  tokenAmount: { amount: string; decimals: number };
}

export async function tokenAccountsByOwner(
  owner: string,
  programId = TOKEN_2022,
): Promise<{ accounts: ParsedTokenAccount[]; source: Source }> {
  const { result, source } = await rpc<WithContext<{ pubkey: string; account: AccountValue<TokenAccountInfo> }[]>>(
    'getTokenAccountsByOwner',
    [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }],
    60 * 1000,
  );
  const accounts: ParsedTokenAccount[] = [];
  for (const { pubkey, account } of result.value) {
    if (Array.isArray(account.data)) continue;
    const info = account.data.parsed.info;
    accounts.push({
      pubkey,
      mint: info.mint,
      owner: info.owner,
      amountRaw: info.tokenAmount.amount,
      frozen: info.state === 'frozen',
    });
  }
  return { accounts, source };
}

export async function largestAccounts(mint: string): Promise<{ accounts: { address: string; amountRaw: string }[]; source: Source }> {
  const { result, source } = await rpc<WithContext<{ address: string; amount: string }[]>>(
    'getTokenLargestAccounts',
    [mint, { commitment: 'confirmed' }],
    60 * 60 * 1000,
  );
  return { accounts: result.value.map((v) => ({ address: v.address, amountRaw: v.amount })), source };
}

export async function tokenAccountOwners(addresses: string[]): Promise<{ owners: (ParsedTokenAccount | null)[]; source: Source }> {
  const { result, source } = await rpc<WithContext<(AccountValue<TokenAccountInfo> | null)[]>>(
    'getMultipleAccounts',
    [addresses, { encoding: 'jsonParsed', commitment: 'confirmed' }],
    60 * 60 * 1000,
  );
  const owners = result.value.map((acc, i) => {
    if (!acc || Array.isArray(acc.data)) return null;
    const info = acc.data.parsed.info;
    return {
      pubkey: addresses[i]!,
      mint: info.mint,
      owner: info.owner,
      amountRaw: info.tokenAmount.amount,
      frozen: info.state === 'frozen',
    };
  });
  return { owners, source };
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function looksLikeAddress(s: string): boolean {
  return BASE58.test(s.trim());
}
