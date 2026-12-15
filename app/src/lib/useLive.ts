"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Live } from "@underpar/core/types";

export type LiveStatus = "live" | "snapshot" | "limited" | "unreachable";

export interface LiveResult<T> {
  value: Live<T>;
  status: LiveStatus;
  /** set when the last request failed; the previous value is kept */
  fault: string | null;
  loading: boolean;
  refresh: () => void;
}

function statusOf<T>(v: Live<T>): LiveStatus {
  if (v.origin === "live") return "live";
  return v.warnings.some((w) => /429|rate/i.test(w)) ? "limited" : "snapshot";
}

export function useLive<T>(path: string | null, initial: Live<T>, everyMs: number): LiveResult<T> {
  const [value, setValue] = useState(initial);
  const [fault, setFault] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const inFlight = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (!path) return;
    inFlight.current?.abort();
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    setLoading(true);
    try {
      const res = await fetch(path, { signal: ctrl.signal, cache: "no-store", headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(res.status === 429 ? "rate limited" : `status ${res.status}`);
      const next = (await res.json()) as Live<T>;
      setValue(next);
      setFault(null);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setFault(e instanceof Error ? e.message : "request failed");
    } finally {
      if (inFlight.current === ctrl) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    if (!path) return;
    const first = window.setTimeout(load, 400);
    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, everyMs);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(tick);
      inFlight.current?.abort();
    };
  }, [path, everyMs, load]);

  const status: LiveStatus = fault ? (/rate/.test(fault) ? "limited" : "unreachable") : statusOf(value);
  return { value, status, fault, loading, refresh: load };
}
