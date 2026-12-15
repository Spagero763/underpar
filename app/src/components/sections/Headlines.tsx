"use client";

import { useMemo, useState } from "react";
import type { Headline } from "@underpar/core/types";
import { Fig } from "@/components/ui/Fig";
import { Leader } from "@/components/ui/Leader";
import { Segmented } from "@/components/ui/Segmented";
import { fmtDate, fmtInt, fmtPct, fmtPts, fmtRatio, fmtUsd } from "@/lib/format";
import ui from "@/components/ui/ui.module.css";
import styles from "./Proof.module.css";

const GROUPS = [
  { value: "anthropic", label: "Anthropic" },
  { value: "spacex", label: "SpaceX" },
  { value: "openai", label: "OpenAI" },
] as const;
type Group = (typeof GROUPS)[number]["value"];

function show(h: Headline): string {
  const v: unknown = h.value;
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v !== "number") return h.unit === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v) : String(v);
  switch (h.unit) {
    case "pct":
      return fmtPct(v);
    case "usd":
      return fmtUsd(v);
    case "pts":
      return fmtPts(v);
    case "ratio":
      return fmtRatio(v);
    case "count":
      return fmtInt(v);
    default:
      return String(v);
  }
}

const FIRST = 12;

export function Headlines({ headlines }: { headlines: Headline[] }) {
  const [group, setGroup] = useState<Group>("anthropic");
  const [all, setAll] = useState(false);
  const rows = useMemo(() => headlines.filter((h) => h.key.startsWith(`${group}.`)), [headlines, group]);
  const shown = all ? rows : rows.slice(0, FIRST);

  return (
    <div className={styles.headlines}>
      <div className={styles.headlinesTop}>
        <Segmented label="Company" size="sm" value={group} onChange={setGroup} options={[...GROUPS]} />
        <p>
          <span className="mono">{headlines.length}</span> figures, each recomputed by a test. Press one for the call behind it.
        </p>
      </div>
      <dl className={styles.headlineList}>
        {shown.map((h) => (
          <Leader key={h.key} label={h.label}>
            <Fig source={h.sources[0]}>
              <span className="mono">{show(h)}</span>
            </Fig>
          </Leader>
        ))}
      </dl>
      {rows.length > FIRST ? (
        <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`} onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      ) : null}
    </div>
  );
}
