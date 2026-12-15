"use client";

import { useId } from "react";
import { motion } from "framer-motion";
import { springControl } from "@/lib/motion";
import styles from "./ui.module.css";

interface Option<T extends string> {
  value: T;
  label: string;
}

interface Props<T extends string> {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
  size?: "sm" | "md";
}

export function Segmented<T extends string>({ label, value, options, onChange, size = "md" }: Props<T>) {
  const group = useId();
  return (
    <div role="radiogroup" aria-label={label} className={`${styles.seg} ${size === "sm" ? styles.segSm : ""}`}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            className={active ? styles.segOn : undefined}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              e.preventDefault();
              const i = options.findIndex((x) => x.value === value);
              const next = options[(i + (e.key === "ArrowRight" ? 1 : options.length - 1)) % options.length];
              if (next) onChange(next.value);
              const sib = e.key === "ArrowRight" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
              const target = (sib ?? (e.key === "ArrowRight" ? e.currentTarget.parentElement?.firstElementChild : e.currentTarget.parentElement?.lastElementChild)) as HTMLElement | null;
              target?.focus();
            }}
          >
            {active ? <motion.span layoutId={`seg-${group}`} className={styles.segPill} transition={springControl} /> : null}
            <span>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
