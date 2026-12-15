const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function toDate(d: string | number | Date): Date {
  return typeof d === "string" && d.length === 10 ? new Date(`${d}T00:00:00Z`) : new Date(d);
}

export function fmtRatio(v: number, dp = 3): string {
  return v.toFixed(dp);
}

const MINUS = "\u2212";

export function fmtPct(v: number, dp = 1): string {
  return `${v < 0 ? MINUS : ""}${Math.abs(v).toFixed(dp)}%`;
}

export function fmtPts(v: number, dp = 1): string {
  const sign = v > 0 ? "+" : v < 0 ? MINUS : "";
  return `${sign}${Math.abs(v).toFixed(dp)} pts`;
}

export function fmtUsd(v: number, dp?: number): string {
  const places = dp ?? (Math.abs(v) >= 1000 ? 0 : 2);
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
  return `${v < 0 ? MINUS : ""}$${s}`;
}

export function fmtCompactUsd(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? MINUS : "";
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}bn`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}m`;
  if (a >= 1e4) return `${sign}$${Math.round(a / 1e3).toLocaleString("en-US")}k`;
  return fmtUsd(v, 0);
}

export function fmtInt(v: number): string {
  return Math.round(v).toLocaleString("en-US");
}

export function fmtNum(v: number, dp = 2): string {
  return v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

export function fmtDate(d: string | number | Date): string {
  const date = toDate(d);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export function fmtDayMonth(d: string | number | Date): string {
  const date = toDate(d);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

export function fmtMonth(d: string | number | Date): string {
  return MONTHS[toDate(d).getUTCMonth()] ?? "";
}

export function fmtTime(d: string | number | Date): string {
  const date = new Date(d);
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm} UTC`;
}

export function fmtDateTime(d: string | number | Date): string {
  return `${fmtDate(new Date(d))}, ${fmtTime(d)}`;
}

/** Upstream notes carry ISO dates; the page writes every date the same way. */
export function plainDates(text: string): string {
  return text.replace(/(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::\d{2})?(?:\.\d+)?(?:Z| UTC)?)?/g, (_m, day: string, time?: string) =>
    time ? `${fmtDate(day)}, ${time} UTC` : fmtDate(day),
  );
}

export function shortAddr(a: string, head = 4, tail = 4): string {
  return a.length <= head + tail + 1 ? a : `${a.slice(0, head)}…${a.slice(-tail)}`;
}

export function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 90) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return fmtDate(iso);
}
