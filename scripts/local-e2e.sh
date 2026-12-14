#!/usr/bin/env bash
set -euo pipefail

# Places, lists, fills and cancels through the sdk on the chain started by scripts/local-validator.sh.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
(cd "$ROOT" && pnpm --filter @underpar/sdk build > /dev/null)
exec node "$ROOT/sdk/scripts/local-e2e.mjs"
