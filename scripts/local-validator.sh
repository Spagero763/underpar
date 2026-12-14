#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOCAL="$ROOT/.local/validator"
FIXTURES="$ROOT/programs/underpar/tests/fixtures"
PROGRAM="$ROOT/target/deploy/underpar.so"

RPC_PORT=${RPC_PORT:-8899}
FAUCET_PORT=${FAUCET_PORT:-9900}
GOSSIP_PORT=${GOSSIP_PORT:-8001}
PORT_RANGE=${PORT_RANGE:-8010-8060}

TOKEN_2022=TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb
# an epoch of the shortest length, and a start past epoch 1050, where the Anthropic mint's
# transfer fee steps down from 500 to 100 basis points
SLOTS_PER_EPOCH=32
START_SLOT=$((1114 * SLOTS_PER_EPOCH))

# the program is built in the bytecode format mainnet runs now (SBPF v3), which validators before release 4 refuse
VALIDATOR=${UNDERPAR_VALIDATOR:-$HOME/agave-4.4.2/solana-release/bin/solana-test-validator}
[ -x "$VALIDATOR" ] || VALIDATOR=$(command -v solana-test-validator || true)
if [ -z "$VALIDATOR" ]; then
  echo "no solana-test-validator found: install Agave 4 or later and set UNDERPAR_VALIDATOR to it" >&2
  exit 1
fi
VERSION=$("$VALIDATOR" --version | cut -d" " -f2)
if [ "${VERSION%%.*}" -lt 4 ]; then
  echo "$VALIDATOR is release $VERSION, which cannot run SBPF v3 programs: set UNDERPAR_VALIDATOR to release 4 or later" >&2
  exit 1
fi

for file in "$FIXTURES/token_2022.so" "$FIXTURES/Pren1FvFX6J3E4kXhJuCiAD5aDmGEb7qJRncwA8Lkhw.json"; do
  if [ ! -f "$file" ]; then
    echo "missing $file: run scripts/fetch-mainnet-fixtures.sh first" >&2
    exit 1
  fi
done

mkdir -p "$LOCAL"
if [ ! -f "$PROGRAM" ]; then
  echo "building the program (slow the first time)"
  (cd "$ROOT" && anchor build --ignore-keys --no-idl > "$LOCAL/build.log" 2>&1) || { cat "$LOCAL/build.log" >&2; exit 1; }
fi
if [ ! -f "$ROOT/sdk/dist/index.js" ]; then
  (cd "$ROOT" && pnpm --filter @underpar/sdk build > "$LOCAL/sdk-build.log" 2>&1) || { cat "$LOCAL/sdk-build.log" >&2; exit 1; }
fi

PROGRAM_ID=$(sed -n 's/^declare_id!("\(.*\)");$/\1/p' "$ROOT/programs/underpar/src/lib.rs")
TREASURY=$(node "$ROOT/sdk/scripts/local-genesis.mjs" "$LOCAL" "$FIXTURES")

cat <<EOF

Underpar local chain. A copy for development, not mainnet.
  - the four mints are the mainnet accounts, byte for byte, with the issuers' keys as their authorities
  - Token-2022 is the mainnet binary
  - balances are written into token accounts at genesis; nothing was minted, so they exceed the mints' supply
  - epochs are $SLOTS_PER_EPOCH slots long and the chain starts in epoch 1114, so the 100 basis point fee is in force

program    $PROGRAM_ID
RPC        http://127.0.0.1:$RPC_PORT
wallets    $LOCAL/addresses.json (keys in $LOCAL/keys, test use only)
ledger     $LOCAL/ledger
validator  $VALIDATOR ($VERSION)

Fund any address from the treasury:  scripts/local-fund.sh <address>

EOF

exec "$VALIDATOR" --reset --quiet \
  --ledger "$LOCAL/ledger" \
  --mint "$TREASURY" \
  --rpc-port "$RPC_PORT" \
  --faucet-port "$FAUCET_PORT" \
  --gossip-port "$GOSSIP_PORT" \
  --dynamic-port-range "$PORT_RANGE" \
  --slots-per-epoch "$SLOTS_PER_EPOCH" \
  --warp-slot "$START_SLOT" \
  --account-dir "$LOCAL/accounts" \
  --bpf-program "$PROGRAM_ID" "$PROGRAM" \
  --bpf-program "$TOKEN_2022" "$FIXTURES/token_2022.so"
