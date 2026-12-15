import "server-only";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface TestCount {
  suite: string;
  what: string;
  count: number;
  command: string;
}

// Read while the page is built, never by a running server, so the bundler is told not to trace these paths.
const ROOT = join(/*turbopackIgnore: true*/ process.cwd(), "..");

function files(dir: string, keep: (name: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "fixtures" || name === "target") continue;
    const path = join(/*turbopackIgnore: true*/ dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path, keep));
    else if (keep(name)) out.push(path);
  }
  return out;
}

function count(dir: string, keep: (name: string) => boolean, pattern: RegExp): number | null {
  try {
    let n = 0;
    for (const file of files(join(/*turbopackIgnore: true*/ ROOT, dir), keep)) n += readFileSync(file, "utf8").match(pattern)?.length ?? 0;
    return n > 0 ? n : null;
  } catch {
    return null;
  }
}

/**
 * Tests counted from the source files when the page is built, so the figure cannot drift from the
 * repository. A suite that cannot be read is left out instead of guessed.
 */
export function testCounts(): TestCount[] {
  const suites: (Omit<TestCount, "count"> & { count: number | null })[] = [
    {
      suite: "Program",
      what: "Rust, on copies of the four mainnet mints and the mainnet Token-2022 binary",
      count: count("programs/underpar", (n) => n.endsWith(".rs"), /#\[test\]/g),
      command: "cargo test",
    },
    {
      suite: "Client",
      what: "TypeScript, the same arithmetic checked against vectors the Rust tests export",
      count: count("sdk/test", (n) => n.endsWith(".test.ts"), /^\s*(it|test)(\.each\([^)]*\))?\(/gm),
      command: "pnpm --filter @underpar/sdk test",
    },
    {
      suite: "Data",
      what: "TypeScript, every headline figure recomputed from the saved responses",
      count: count("core/test", (n) => n.endsWith(".test.ts"), /^\s*(it|test)(\.each\([^)]*\))?\(/gm),
      command: "pnpm --filter @underpar/core test",
    },
  ];
  return suites.filter((s): s is TestCount => s.count !== null);
}

/**
 * Compute units per instruction, as the Rust test `compute_units_on_the_real_mints` prints them.
 * Copied by hand on 14 Dec 2026; rerun `cargo test compute_units -- --nocapture` after any program change.
 */
export const COMPUTE_UNITS: { label: string; units: number }[] = [
  { label: "Place an offer of the locked token", units: 38_894 },
  { label: "Fill part of it", units: 44_510 },
  { label: "Fill the last of it, closing the vault", units: 51_385 },
  { label: "Cancel it", units: 23_220 },
  { label: "Place a bid for the locked token", units: 34_381 },
  { label: "Fill part of a bid", units: 40_220 },
  { label: "Fill the last of a bid", units: 43_716 },
  { label: "Cancel a bid", units: 19_115 },
];

export const COMPUTE_LIMIT = 200_000;

export function programBytes(): number | null {
  try {
    return statSync(join(/*turbopackIgnore: true*/ ROOT, "target/deploy/underpar.so")).size;
  } catch {
    return null;
  }
}
