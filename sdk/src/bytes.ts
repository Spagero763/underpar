import { PublicKey } from "@solana/web3.js";

/** Reads little-endian fields in order. */
export class Reader {
  private readonly view: DataView;
  offset: number;

  constructor(private readonly bytes: Uint8Array, offset = 0) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.offset = offset;
  }

  u8(): number {
    return this.view.getUint8(this.offset++);
  }

  u16(): number {
    const value = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return value;
  }

  u32(): number {
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }

  u64(): bigint {
    const value = this.view.getBigUint64(this.offset, true);
    this.offset += 8;
    return value;
  }

  i64(): bigint {
    const value = this.view.getBigInt64(this.offset, true);
    this.offset += 8;
    return value;
  }

  key(): PublicKey {
    const value = new PublicKey(this.bytes.subarray(this.offset, this.offset + 32));
    this.offset += 32;
    return value;
  }

  /** A key where all zeroes means none, as Token-2022 extensions store them. */
  optionalKey(): PublicKey | null {
    const value = this.key();
    return value.equals(PublicKey.default) ? null : value;
  }

  get remaining(): number {
    return this.bytes.byteLength - this.offset;
  }
}

export function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return bytes.length >= prefix.length && prefix.every((byte, i) => bytes[i] === byte);
}

export function u64Bytes(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
}
