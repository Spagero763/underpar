export type Cluster = "mainnet" | "mainnet-beta" | "devnet" | "localnet";

export function explorerUrl(kind: "address" | "tx", value: string, cluster: Cluster = "mainnet"): string {
  const base = `https://explorer.solana.com/${kind}/${value}`;
  if (cluster === "devnet") return `${base}?cluster=devnet`;
  if (cluster === "localnet") {
    const node = process.env.NEXT_PUBLIC_UNDERPAR_RPC_URL ?? "http://127.0.0.1:8899";
    return `${base}?cluster=custom&customUrl=${encodeURIComponent(node)}`;
  }
  return base;
}

export function clusterName(cluster: Cluster): string {
  return cluster === "mainnet" || cluster === "mainnet-beta" ? "mainnet" : cluster === "devnet" ? "devnet" : "a local chain";
}
