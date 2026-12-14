import { PublicKey } from "@solana/web3.js";

export const DEFAULT_PROGRAM_ID = new PublicKey("BjsP6MNoKKJRx21pdukSMpExKLm1923vGLwnDeeMvYhj");

export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const TOKEN_2022_PROGRAM_ID = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const CLOCK_SYSVAR = new PublicKey("SysvarC1ock11111111111111111111111111111111");

/** The locked tokens and the public shares they convert to, as they are on mainnet. */
export const MAINNET_PAIRS = [
  {
    name: "Anthropic",
    locked: new PublicKey("Pren1FvFX6J3E4kXhJuCiAD5aDmGEb7qJRncwA8Lkhw"),
    public: new PublicKey("ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe"),
  },
  {
    name: "SpaceX",
    locked: new PublicKey("PreANxuXjsy2pvisWWMNB6YaJNzr7681wJJr2rHsfTh"),
    public: new PublicKey("SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb"),
  },
] as const;

export const ORDER_SEED = "order";
export const VAULT_SEED = "vault";

export const BPS = 10_000n;
export const U64_MAX = (1n << 64n) - 1n;

/** Byte length of an order account, discriminator included. */
export const ORDER_SIZE = 134;
export const ORDER_OFFSETS = { maker: 8, giveMint: 40, getMint: 72 } as const;

export const DISCRIMINATORS = {
  place: [143, 53, 56, 40, 41, 16, 5, 75],
  fill: [168, 96, 183, 163, 92, 10, 40, 160],
  cancel: [232, 219, 223, 41, 219, 236, 220, 190],
  order: [134, 173, 223, 185, 77, 86, 28, 51],
  placed: [182, 12, 15, 19, 155, 29, 175, 156],
  filled: [134, 4, 17, 63, 221, 45, 177, 173],
  cancelled: [136, 23, 42, 65, 143, 233, 234, 46],
} as const;
