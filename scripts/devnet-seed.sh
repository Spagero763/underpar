#!/usr/bin/env bash
set -euo pipefail

# Leaves five resting orders on the devnet mock pair from the test maker wallet that scripts/devnet-setup.sh
# funded, so a visitor with one wallet has something to fill. Safe to run again: it places only what is missing.

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEYS=${UNDERPAR_KEYS_DIR:-$ROOT/.keys}
FILE=${UNDERPAR_DEPLOYMENT:-$ROOT/sdk/deployments/devnet.json}
read_field() { node -e "console.log(require(process.argv[1])[process.argv[2]] ?? \"\")" "$FILE" "$1"; }

[ "$(read_field deployed)" = "true" ] || { echo "nothing is deployed: run scripts/devnet-setup.sh first" >&2; exit 1; }
[ -f "$KEYS/devnet-smoke-maker.json" ] || { echo "no test maker key in $KEYS" >&2; exit 1; }
(cd "$ROOT" && pnpm --filter @underpar/sdk build > /dev/null)
exec node "$ROOT/sdk/scripts/devnet-seed.mjs" "${UNDERPAR_DEVNET_RPC:-$(read_field rpcUrl)}" "$(read_field programId)" \
  "$(read_field lockedMint)" "$(read_field publicMint)" "$KEYS"
