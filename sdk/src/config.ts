import { PublicKey } from "@solana/web3.js";
import { DEFAULT_PROGRAM_ID } from "./constants.js";

export type Cluster = "mainnet-beta" | "devnet" | "localnet";

export interface Config {
  cluster: Cluster;
  rpcUrl: string;
  programId: PublicKey;
}

export interface ConfigInput {
  cluster?: string;
  rpcUrl?: string;
  programId?: string;
}

export const DEFAULT_RPC: Record<Cluster, string> = {
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
  devnet: "https://api.devnet.solana.com",
  localnet: "http://127.0.0.1:8899",
};

// each name is written out in full so a bundler that inlines public variables can find it
function fromEnv(): ConfigInput {
  if (typeof process === "undefined" || !process.env) return {};
  return {
    cluster: process.env.NEXT_PUBLIC_UNDERPAR_CLUSTER ?? process.env.UNDERPAR_CLUSTER,
    rpcUrl: process.env.NEXT_PUBLIC_UNDERPAR_RPC_URL ?? process.env.UNDERPAR_RPC_URL,
    programId: process.env.NEXT_PUBLIC_UNDERPAR_PROGRAM_ID ?? process.env.UNDERPAR_PROGRAM_ID,
  };
}

function isCluster(value: string): value is Cluster {
  return value === "mainnet-beta" || value === "devnet" || value === "localnet";
}

/** Cluster, RPC and program id from the arguments, then the environment, then the defaults. */
export function resolveConfig(input: ConfigInput = {}): Config {
  const env = fromEnv();
  const cluster = input.cluster || env.cluster || "devnet";
  if (!isCluster(cluster)) throw new Error(`unknown cluster: ${cluster}`);
  const programId = input.programId || env.programId;
  return {
    cluster,
    rpcUrl: input.rpcUrl || env.rpcUrl || DEFAULT_RPC[cluster],
    programId: programId ? new PublicKey(programId) : DEFAULT_PROGRAM_ID,
  };
}

export function explorerUrl(kind: "address" | "tx", value: string, cluster: Cluster, rpcUrl = DEFAULT_RPC[cluster]): string {
  const base = `https://explorer.solana.com/${kind}/${value}`;
  if (cluster === "mainnet-beta") return base;
  if (cluster === "devnet") return `${base}?cluster=devnet`;
  return `${base}?cluster=custom&customUrl=${encodeURIComponent(rpcUrl)}`;
}
