"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Source } from "@underpar/core/types";
import { creditFor, curlFor } from "@/lib/sources";
import { fmtDateTime } from "@/lib/format";
import styles from "./ui.module.css";

interface Props {
  source: Source | null | undefined;
  children: ReactNode;
  /** extra line for figures we compute ourselves */
  note?: string;
  className?: string;
}

export function Fig({ source, children, note, className }: Props) {
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const [copied, setCopied] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const id = useId();

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  if (!source) return <span className={className}>{children}</span>;

  const toggle = () => {
    const rect = wrap.current?.getBoundingClientRect();
    if (rect) setAlignRight(rect.left > window.innerWidth / 2);
    setCopied(false);
    setOpen((v) => !v);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(curlFor(source));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <span ref={wrap} className={`${styles.fig} ${className ?? ""}`}>
      <button
        type="button"
        className={styles.figBtn}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
      >
        {children}
        <span className="visually-hidden">, show the source of this figure</span>
      </button>
      {open ? (
        <span id={id} role="note" className={`${styles.figPop} ${alignRight ? styles.figPopRight : ""}`}>
          <span className={styles.figPopLabel}>{source.label}</span>
          <span className={styles.figPopMeta}>
            {creditFor(source)}. Read {fmtDateTime(source.fetchedAt)}.
          </span>
          {note ? <span className={styles.figPopMeta}>{note}</span> : null}
          <span className={styles.figPopActions}>
            {source.method === "POST" ? null : (
              <a href={source.url} target="_blank" rel="noreferrer">
                Open the call
              </a>
            )}
            <button type="button" onClick={copy}>
              {copied ? "Copied" : "Copy as curl"}
            </button>
          </span>
        </span>
      ) : null}
    </span>
  );
}
