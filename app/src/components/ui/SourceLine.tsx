"use client";

import { useId, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { Source } from "@underpar/core/types";
import { creditFor, creditsIn, uniqueSources } from "@/lib/sources";
import { fmtDateTime } from "@/lib/format";
import { springLayout } from "@/lib/motion";
import styles from "./ui.module.css";

interface Props {
  sources: Source[];
  /** say which figures in the block are our own arithmetic */
  own?: string;
}

export function SourceLine({ sources, own }: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const list = uniqueSources(sources);
  const credits = creditsIn(list);

  return (
    <div className={styles.sourceLine}>
      <p>
        {credits.map((c) => (
          <span key={c} className={styles.credit}>
            {c}
          </span>
        ))}
        {own ? <span className={styles.own}>{own}</span> : null}
        {list.length > 0 ? (
          <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
            {open ? "Hide" : "Show"} the {list.length === 1 ? "call" : `${list.length} calls`} behind this
          </button>
        ) : null}
      </p>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.ol
            id={id}
            className={styles.sourceList}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={springLayout}
          >
            {list.map((s, i) => (
              <li key={`${s.url}${i}`}>
                <span className="mono">{String(i + 1).padStart(2, "0")}</span>
                <span>
                  {s.method === "POST" ? (
                    <span>
                      {s.label} <span className="mono">POST {new URL(s.url).host}</span>
                    </span>
                  ) : (
                    <a href={s.url} target="_blank" rel="noreferrer">
                      {s.label}
                    </a>
                  )}
                  <em>
                    {creditFor(s)}, {fmtDateTime(s.fetchedAt)}
                  </em>
                </span>
              </li>
            ))}
          </motion.ol>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
