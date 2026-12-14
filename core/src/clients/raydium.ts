import type { Source } from '../types';
import { rpc } from './solana';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

const u128le = (b: Uint8Array, at: number): bigint => {
  let n = 0n;
  for (let i = 15; i >= 0; i--) n = (n << 8n) | BigInt(b[at + i]!);
  return n;
};

export interface ClmmPool {
  address: string;
  ammConfig: string;
  mint0: string;
  mint1: string;
  decimals0: number;
  decimals1: number;
  liquidity: bigint;
  sqrtPriceX64: bigint;
  /** raw units of token1 per raw unit of token0, before any fee */
  rawPrice1Per0: number;
  /** pool swap fee in basis points, from the pool's AmmConfig account */
  tradeFeeBps: number;
  slot: number;
  source: Source;
}

// Raydium CLMM PoolState after the 8-byte discriminator: bump u8, amm_config, owner, token_mint_0, token_mint_1,
// token_vault_0, token_vault_1, observation_key (32 each), decimals u8 x2, tick_spacing u16, liquidity u128, sqrt_price_x64 u128.
const OFF = { ammConfig: 9, mint0: 73, mint1: 105, decimals0: 233, decimals1: 234, liquidity: 237, sqrtPrice: 253 };
// AmmConfig: discriminator 8, bump u8, index u16, owner 32, protocol_fee_rate u32, trade_fee_rate u32 (millionths).
const TRADE_FEE_OFFSET = 47;

interface Raw {
  context: { slot: number };
  value: ({ data: [string, string]; owner: string } | null)[];
}

const decode = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'));

export function parseClmmPool(data: Uint8Array): Omit<ClmmPool, 'address' | 'tradeFeeBps' | 'slot' | 'source'> {
  const sqrtPriceX64 = u128le(data, OFF.sqrtPrice);
  const sqrt = Number(sqrtPriceX64) / 2 ** 64;
  return {
    ammConfig: base58(data.slice(OFF.ammConfig, OFF.ammConfig + 32)),
    mint0: base58(data.slice(OFF.mint0, OFF.mint0 + 32)),
    mint1: base58(data.slice(OFF.mint1, OFF.mint1 + 32)),
    decimals0: data[OFF.decimals0]!,
    decimals1: data[OFF.decimals1]!,
    liquidity: u128le(data, OFF.liquidity),
    sqrtPriceX64,
    rawPrice1Per0: sqrt * sqrt,
  };
}

export async function readClmmPools(addresses: string[]): Promise<ClmmPool[]> {
  const pools = await rpc<Raw>('getMultipleAccounts', [addresses, { encoding: 'base64', commitment: 'confirmed' }], 45 * 1000);
  const parsed = addresses.map((address, i) => {
    const acc = pools.result.value[i];
    if (!acc) throw new Error(`pool account missing: ${address}`);
    return { address, ...parseClmmPool(decode(acc.data[0])) };
  });
  const configs = [...new Set(parsed.map((p) => p.ammConfig))];
  const cfg = await rpc<Raw>('getMultipleAccounts', [configs, { encoding: 'base64', commitment: 'confirmed' }], 24 * 60 * 60 * 1000);
  const feeByConfig = new Map<string, number>();
  configs.forEach((c, i) => {
    const acc = cfg.result.value[i];
    if (!acc) throw new Error(`fee account missing: ${c}`);
    const d = decode(acc.data[0]);
    const millionths = new DataView(d.buffer, d.byteOffset).getUint32(TRADE_FEE_OFFSET, true);
    feeByConfig.set(c, millionths / 100);
  });
  return parsed.map((p) => ({
    ...p,
    tradeFeeBps: feeByConfig.get(p.ammConfig)!,
    slot: pools.result.context.slot,
    source: { ...pools.source, label: 'Solana RPC getMultipleAccounts, pool state' },
  }));
}

/** Public shares per locked share-equivalent at the pool's current price, before transfer fee and pool fee. */
export function spotRatioOfPar(
  pool: Pick<ClmmPool, 'mint0' | 'mint1' | 'rawPrice1Per0'>,
  locked: { mint: string; decimals: number; multiplier: number },
  pub: { mint: string; decimals: number; multiplier: number },
): number {
  const publicRawPerLockedRaw =
    pool.mint0 === locked.mint && pool.mint1 === pub.mint
      ? pool.rawPrice1Per0
      : pool.mint1 === locked.mint && pool.mint0 === pub.mint
        ? 1 / pool.rawPrice1Per0
        : NaN;
  if (Number.isNaN(publicRawPerLockedRaw)) throw new Error('pool does not hold this pair');
  const publicSharesPerRaw = (pub.multiplier / 10 ** pub.decimals) * publicRawPerLockedRaw;
  const shareEqPerRaw = locked.multiplier / 10 ** locked.decimals;
  return publicSharesPerRaw / shareEqPerRaw;
}
