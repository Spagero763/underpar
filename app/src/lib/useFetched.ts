"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface Fetched<T> {
  value: T | null;
  /** "rate limited", "status 502" and the like; the previous value is kept */
  fault: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

/** Reads a JSON route once, then again every `everyMs` while the tab is visible. Pass null to stay idle. */
export function useFetched<T>(path: string | null, everyMs: number | null = null): Fetched<T> {
  const [state, setState] = useState<{ path: string | null; value: T | null }>({ path, value: null });
  const [fault, setFault] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const off = useRef(false);

  const load = useCallback(async () => {
    if (!path) return;
    inFlight.current?.abort();
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    setLoading(true);
    try {
      // the routes send stale-while-revalidate for the CDN; a browser honouring it would show each reading one poll late
      const res = await fetch(path, { signal: ctrl.signal, cache: "no-store", headers: { accept: "application/json" } });
      // 503 is this server saying live calls are switched off; asking again would not change that
      off.current = res.status === 503;
      if (!res.ok) throw new Error(res.status === 429 ? "rate limited" : `status ${res.status}`);
      const value = (await res.json()) as T;
      setState({ path, value });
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
    const first = window.setTimeout(load, 0);
    const tick =
      everyMs === null
        ? null
        : window.setInterval(() => {
            if (document.visibilityState === "visible" && !off.current) void load();
          }, everyMs);
    return () => {
      window.clearTimeout(first);
      if (tick !== null) window.clearInterval(tick);
      inFlight.current?.abort();
    };
  }, [path, everyMs, load]);

  return { value: state.path === path ? state.value : null, fault, loading: loading || (path !== null && state.path !== path), refresh: load };
}
