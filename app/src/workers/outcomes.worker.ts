import { outcomes } from "@underpar/core/math";
import type { OutcomeInput, OutcomeSet } from "@underpar/core/types";

export interface SweepRequest {
  id: number;
  inputs: OutcomeInput[];
}

export interface SweepResponse {
  id: number;
  sets: (OutcomeSet | null)[];
}

addEventListener("message", (e: MessageEvent<SweepRequest>) => {
  const sets = e.data.inputs.map((input) => {
    try {
      return outcomes(input);
    } catch {
      return null;
    }
  });
  const reply: SweepResponse = { id: e.data.id, sets };
  postMessage(reply);
});
