const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Shape check only: 32 to 44 base58 characters. The RPC read is the real test. */
export function isAddress(v: string): boolean {
  return BASE58.test(v.trim());
}
