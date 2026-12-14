#!/usr/bin/env bash
set -euo pipefail

# Sends 10 SOL and test balances of the four mints from the local chain's treasury wallet to an address.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ $# -lt 1 ]; then
  echo "usage: scripts/local-fund.sh <address> [share-equivalents of each token, default 100]" >&2
  exit 1
fi
exec node "$ROOT/sdk/scripts/local-fund.mjs" "$@"
