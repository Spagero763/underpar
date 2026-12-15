import type { ReactNode } from "react";
import styles from "./Section.module.css";

interface Props {
  id: string;
  no: string;
  title: ReactNode;
  lede?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  /** let the body run to the right edge of the grid instead of the text column */
  wide?: boolean;
}

export function Section({ id, no, title, lede, aside, children }: Props) {
  return (
    <section id={id} className={styles.section} aria-labelledby={`${id}-title`}>
      <div className={styles.rule} aria-hidden="true" />
      <div className={styles.head}>
        <p className={styles.folio}>
          <span className="visually-hidden">Section </span>
          <span className="display">{no}</span>
        </p>
        <div className={styles.titleRow}>
          <h2 id={`${id}-title`} className={`display ${styles.title}`}>
            {title}
          </h2>
          {aside ? <div className={styles.aside}>{aside}</div> : null}
        </div>
        {lede ? <div className={styles.lede}>{lede}</div> : null}
      </div>
      <div className={styles.body}>{children}</div>
    </section>
  );
}
