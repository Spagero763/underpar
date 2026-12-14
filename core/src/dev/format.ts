const isPrimitive = (v: unknown) => v === null || typeof v !== 'object';

function inline(v: unknown): string | null {
  if (isPrimitive(v)) return JSON.stringify(v);
  if (Array.isArray(v)) {
    if (v.length > 8 || !v.every(isPrimitive)) return null;
    return `[${v.map((x) => JSON.stringify(x)).join(', ')}]`;
  }
  const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
  if (!entries.every(([, x]) => isPrimitive(x))) return null;
  return `{ ${entries.map(([k, x]) => `${JSON.stringify(k)}: ${JSON.stringify(x)}`).join(', ')} }`;
}

/** JSON with one record per line where a record is short, so diffs of the snapshot stay readable. */
export function prettyJson(value: unknown, width = 220): string {
  const walk = (v: unknown, indent: string): string => {
    if (isPrimitive(v)) return JSON.stringify(v);
    const one = inline(v);
    if (one !== null && one.length <= width) return one;
    const next = indent + '  ';
    if (Array.isArray(v)) {
      if (v.length === 0) return '[]';
      return `[\n${v.map((x) => next + walk(x, next)).join(',\n')}\n${indent}]`;
    }
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    if (entries.length === 0) return '{}';
    return `{\n${entries.map(([k, x]) => `${next}${JSON.stringify(k)}: ${walk(x, next)}`).join(',\n')}\n${indent}}`;
  };
  return walk(value, '') + '\n';
}
