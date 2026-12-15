"use client";

import { useEffect, useRef, useState } from "react";
import type { OutcomeInput, OutcomeSet } from "@underpar/core/types";
import type { SweepRequest, SweepResponse } from "@/workers/outcomes.worker";

/** Runs a batch of outcome sets in a worker. Null until the first answer; the last answer stays while a newer batch is out. */
export function useSweep(inputs: OutcomeInput[] | null): (OutcomeSet | null)[] | null {
  const worker = useRef<Worker | null>(null);
  const seq = useRef(0);
  const [result, setResult] = useState<{ id: number; sets: (OutcomeSet | null)[] } | null>(null);

  useEffect(() => {
    const w = new Worker(new URL("../workers/outcomes.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    w.onmessage = (e: MessageEvent<SweepResponse>) => {
      if (e.data.id === seq.current) setResult(e.data);
    };
    return () => {
      w.terminate();
      worker.current = null;
    };
  }, []);

  useEffect(() => {
    if (!inputs || !worker.current) return;
    const id = ++seq.current;
    const req: SweepRequest = { id, inputs };
    worker.current.postMessage(req);
  }, [inputs]);

  return result?.sets ?? null;
}
