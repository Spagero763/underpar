/** A cache window in words: "every 45 seconds", "every 30 minutes", "once an hour". */
export function every(seconds: number): string {
  if (seconds < 90) return `every ${seconds} seconds`;
  if (seconds < 3600) return `every ${Math.round(seconds / 60)} minutes`;
  const h = Math.round(seconds / 3600);
  return h === 1 ? "once an hour" : `every ${h} hours`;
}
