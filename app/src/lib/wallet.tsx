"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Wallet, WalletAccount } from "@wallet-standard/base";

const CONNECT = "standard:connect";
const DISCONNECT = "standard:disconnect";
const SIGN = "solana:signTransaction";
const REMEMBER = "underpar.wallet";

interface ConnectFeature {
  connect(input?: { silent?: boolean }): Promise<{ accounts: readonly WalletAccount[] }>;
}
interface DisconnectFeature {
  disconnect(): Promise<void>;
}
interface SignFeature {
  signTransaction(...inputs: { account: WalletAccount; transaction: Uint8Array; chain?: string }[]): Promise<{ signedTransaction: Uint8Array }[]>;
}

export type Chain = "solana:mainnet" | "solana:devnet" | "solana:localnet";

export interface Account {
  address: string;
  /** wallet name, or "Throwaway wallet" */
  label: string;
  icon: string | null;
  kind: "standard" | "throwaway";
}

export interface WalletOption {
  name: string;
  icon: string;
}

interface WalletState {
  /** wallets found in this browser that can sign a Solana transaction */
  options: WalletOption[];
  account: Account | null;
  connecting: boolean;
  fault: string | null;
  connect: (name: string) => Promise<void>;
  /** a key made in this tab and kept in memory only; for test clusters */
  startThrowaway: () => Promise<void>;
  disconnect: () => void;
  /** signs a serialized transaction and returns it serialized; rejects if the user declines */
  sign: (transaction: Uint8Array, chain: Chain) => Promise<Uint8Array>;
}

const Ctx = createContext<WalletState | null>(null);

function feature<T>(wallet: Wallet, name: string): T | null {
  return (wallet.features as Record<string, unknown>)[name] as T | null;
}

function usable(wallet: Wallet): boolean {
  return Boolean(feature(wallet, CONNECT) && feature(wallet, SIGN) && wallet.chains.some((c) => c.startsWith("solana:")));
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<readonly Wallet[]>([]);
  const [account, setAccount] = useState<Account | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [fault, setFault] = useState<string | null>(null);
  const live = useRef<{ wallet: Wallet; account: WalletAccount } | null>(null);
  const throwaway = useRef<{ secretKey: Uint8Array } | null>(null);

  const adopt = useCallback((wallet: Wallet, accounts: readonly WalletAccount[]) => {
    const first = accounts.find((a) => a.chains.some((c) => c.startsWith("solana:"))) ?? accounts[0];
    if (!first) return false;
    live.current = { wallet, account: first };
    throwaway.current = null;
    setAccount({ address: first.address, label: wallet.name, icon: wallet.icon, kind: "standard" });
    return true;
  }, []);

  useEffect(() => {
    let off: (() => void)[] = [];
    let gone = false;
    void import("@wallet-standard/app").then(({ getWallets }) => {
      if (gone) return;
      const registry = getWallets();
      const read = () => setWallets(registry.get().filter(usable));
      read();
      off = [registry.on("register", read), registry.on("unregister", read)];

      // a wallet the visitor approved before reconnects without a prompt; any other stays untouched
      let remembered: string | null = null;
      try {
        remembered = window.localStorage.getItem(REMEMBER);
      } catch {
        remembered = null;
      }
      const known = remembered ? registry.get().find((w) => w.name === remembered && usable(w)) : null;
      if (known) {
        feature<ConnectFeature>(known, CONNECT)
          ?.connect({ silent: true })
          .then((r) => adopt(known, r.accounts))
          .catch(() => undefined);
      }
    });
    return () => {
      gone = true;
      off.forEach((f) => f());
    };
  }, [adopt]);

  const connect = useCallback(
    async (name: string) => {
      const wallet = wallets.find((w) => w.name === name);
      if (!wallet) return;
      setConnecting(true);
      setFault(null);
      try {
        const res = await feature<ConnectFeature>(wallet, CONNECT)!.connect();
        if (!adopt(wallet, res.accounts)) throw new Error("The wallet shared no account.");
        try {
          window.localStorage.setItem(REMEMBER, wallet.name);
        } catch {
          // storage can be blocked; reconnecting by hand still works
        }
      } catch (e) {
        setFault(e instanceof Error && e.message ? e.message : "The wallet did not connect.");
      } finally {
        setConnecting(false);
      }
    },
    [wallets, adopt],
  );

  const startThrowaway = useCallback(async () => {
    const { Keypair } = await import("@solana/web3.js");
    const pair = Keypair.generate();
    live.current = null;
    throwaway.current = { secretKey: pair.secretKey };
    setFault(null);
    setAccount({ address: pair.publicKey.toBase58(), label: "Throwaway wallet", icon: null, kind: "throwaway" });
  }, []);

  const disconnect = useCallback(() => {
    const current = live.current;
    live.current = null;
    throwaway.current = null;
    setAccount(null);
    try {
      window.localStorage.removeItem(REMEMBER);
    } catch {
      // nothing to forget
    }
    if (current) void feature<DisconnectFeature>(current.wallet, DISCONNECT)?.disconnect().catch(() => undefined);
  }, []);

  const sign = useCallback(async (transaction: Uint8Array, chain: Chain) => {
    if (throwaway.current) {
      const { Keypair, Transaction } = await import("@solana/web3.js");
      const tx = Transaction.from(transaction);
      tx.partialSign(Keypair.fromSecretKey(throwaway.current.secretKey));
      return new Uint8Array(tx.serialize());
    }
    const current = live.current;
    if (!current) throw new Error("No wallet is connected.");
    const signer = feature<SignFeature>(current.wallet, SIGN);
    if (!signer) throw new Error("This wallet cannot sign a Solana transaction.");
    const [out] = await signer.signTransaction({ account: current.account, transaction, chain });
    if (!out) throw new Error("The wallet returned nothing.");
    return out.signedTransaction;
  }, []);

  const value = useMemo<WalletState>(
    () => ({
      options: wallets.map((w) => ({ name: w.name, icon: w.icon })),
      account,
      connecting,
      fault,
      connect,
      startThrowaway,
      disconnect,
      sign,
    }),
    [wallets, account, connecting, fault, connect, startThrowaway, disconnect, sign],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet outside WalletProvider");
  return v;
}

export function chainFor(cluster: "mainnet-beta" | "devnet" | "localnet"): Chain {
  return cluster === "mainnet-beta" ? "solana:mainnet" : cluster === "devnet" ? "solana:devnet" : "solana:localnet";
}
