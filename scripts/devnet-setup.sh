#!/usr/bin/env bash
set -euo pipefail

# Deploys the program to devnet with no upgrade authority, next to a mock pair of mints that carry the
# extension set of the real ones. Safe to run again: every step first checks whether it is already done.
#
#   UNDERPAR_PAYER        keypair that pays (default: the solana CLI's configured keypair). Needs the program's rent
#                         plus 0.3 SOL, about 1.01 SOL at devnet's rent on 14 Dec 2026.
#   UNDERPAR_DEVNET_RPC   RPC to use (default: https://api.devnet.solana.com)
#   UNDERPAR_DEPLOY_FLAGS extra flags for `solana program deploy`, for example --use-rpc
#   UNDERPAR_SOLANA       solana CLI of release 4 or later, used to deploy (default: ~/agave-4.4.2/solana-release/bin/solana)
#   UNDERPAR_KEYS_DIR     where generated keys go (default: .keys, which git ignores)
#   UNDERPAR_DEPLOYMENT   the address file to write (default: sdk/deployments/devnet.json)
#
# Nothing secret is printed.

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEYS=${UNDERPAR_KEYS_DIR:-$ROOT/.keys}
OUT=${UNDERPAR_DEPLOYMENT:-$ROOT/sdk/deployments/devnet.json}
RPC=${UNDERPAR_DEVNET_RPC:-https://api.devnet.solana.com}
PAYER=${UNDERPAR_PAYER:-$(solana config get keypair | sed 's/^Key Path: //')}
MAINNET_GENESIS=5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d
TOKEN_2022=TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb
SMOKE_SOL=0.05

step() { printf '\n== %s\n' "$*"; }
fail() { echo "$*" >&2; exit 1; }
address() { solana address -k "$1"; }
exists() { solana account -u "$RPC" "$1" > /dev/null 2>&1; }

# Mainnet and devnet now take only SBPF v3 programs, which is what anchor builds. A solana CLI older than
# release 4 does not know that and refuses to upload one, so the deploy step needs a newer CLI.
DEPLOYER=${UNDERPAR_SOLANA:-$HOME/agave-4.4.2/solana-release/bin/solana}
[ -x "$DEPLOYER" ] || DEPLOYER=$(command -v solana || true)
newkey() {
  [ -f "$1" ] || solana-keygen new --no-bip39-passphrase --silent --outfile "$1" > /dev/null 2>&1
  chmod 600 "$1"
}
token() { spl-token -u "$RPC" --fee-payer "$PAYER" "$@"; }

for tool in solana solana-keygen spl-token anchor node pnpm; do
  command -v "$tool" > /dev/null || fail "missing $tool"
done
[ -f "$PAYER" ] || fail "no payer keypair at $PAYER: set UNDERPAR_PAYER"
DEPLOYER_VERSION=$("$DEPLOYER" --version | cut -d" " -f2)
[ "${DEPLOYER_VERSION%%.*}" -ge 4 ] || fail "$DEPLOYER is release $DEPLOYER_VERSION: set UNDERPAR_SOLANA to a solana CLI of release 4 or later"
[ "$(solana genesis-hash -u "$RPC")" != "$MAINNET_GENESIS" ] || fail "this script is for devnet or a local validator, not mainnet"
git -C "$ROOT" check-ignore -q "$KEYS/x" || fail "$KEYS is not ignored by git: refusing to generate keys there"

mkdir -p "$KEYS"
chmod 700 "$KEYS"
cd "$ROOT"

step "program address"
PROGRAM_KEY="$KEYS/underpar-program.json"
DECLARED=$(sed -n 's/^declare_id!("\(.*\)");$/\1/p' programs/underpar/src/lib.rs)
BUILT="target/deploy/underpar-keypair.json"
if [ ! -f "$PROGRAM_KEY" ] && [ -f "$BUILT" ] && [ "$(address "$BUILT")" = "$DECLARED" ]; then
  cp "$BUILT" "$PROGRAM_KEY"
fi
newkey "$PROGRAM_KEY"
PROGRAM_ID=$(address "$PROGRAM_KEY")
if [ "$PROGRAM_ID" != "$DECLARED" ]; then
  sed -i "s/$DECLARED/$PROGRAM_ID/g" programs/underpar/src/lib.rs Anchor.toml sdk/src/constants.ts
  echo "the program id is now $PROGRAM_ID in lib.rs, Anchor.toml and sdk/src/constants.ts: commit these files"
fi
echo "$PROGRAM_ID"

step "build"
mkdir -p target/deploy
cp "$PROGRAM_KEY" "$BUILT"
anchor build > "$KEYS/build.log" 2>&1 || { tail -40 "$KEYS/build.log" >&2; fail "anchor build failed"; }
cp target/idl/underpar.json sdk/src/idl/underpar.json
if [ "$PROGRAM_ID" != "$DECLARED" ]; then
  UNDERPAR_WRITE_VECTORS=1 cargo test --test client_vectors > /dev/null 2>&1 || fail "could not refresh sdk/test/vectors.json"
fi
pnpm --filter @underpar/sdk build > /dev/null
SIZE=$(stat -c %s target/deploy/underpar.so)
RENT=$(solana rent -u "$RPC" --lamports $((SIZE + 45)) | awk '/Rent-exempt minimum/ {print $3}')
echo "$SIZE bytes, $RENT lamports of rent"

step "payer"
BALANCE=$(solana balance -u "$RPC" --lamports "$(address "$PAYER")" | awk '{print $1}')
echo "$(address "$PAYER") holds $BALANCE lamports"
if ! exists "$PROGRAM_ID"; then
  # the rent goes into the upload buffer and moves from there into the program; the rest covers the
  # mock mints, the two test wallets and fees
  NEEDED=$((RENT + 300000000))
  [ "$BALANCE" -ge "$NEEDED" ] || fail "the payer needs $NEEDED lamports to deploy: fund it at https://faucet.solana.com and run this again"
fi

step "mock mints"
ISSUER_KEY="$KEYS/devnet-issuer.json"
newkey "$ISSUER_KEY"
ISSUER=$(address "$ISSUER_KEY")
create_mint() {
  local key=$1 name=$2 symbol=$3
  shift 3
  newkey "$key"
  if exists "$(address "$key")"; then
    echo "$(address "$key") exists"
    return
  fi
  token create-token --program-2022 --mint-authority "$ISSUER" --enable-freeze --default-account-state initialized \
    --enable-permanent-delegate --enable-pause --enable-transfer-hook --enable-metadata "$@" "$key" > /dev/null
  token initialize-metadata "$(address "$key")" "$name" "$symbol" "" --mint-authority "$ISSUER_KEY" > /dev/null
  echo "$(address "$key") created"
}
# the largest fee the real mints allow is the whole of u64, written here in tokens of nine decimals
create_mint "$KEYS/devnet-locked-mint.json" "Underpar mock locked share" MLOCK --decimals 9 --ui-amount-multiplier 10 \
  --transfer-fee-basis-points 100 --transfer-fee-maximum-fee 18446744073.709551615
create_mint "$KEYS/devnet-public-mint.json" "Underpar mock public share" MSHARE --decimals 6 --ui-amount-multiplier 1
LOCKED=$(address "$KEYS/devnet-locked-mint.json")
PUBLIC=$(address "$KEYS/devnet-public-mint.json")

step "deploy"
if exists "$PROGRAM_ID"; then
  echo "$PROGRAM_ID is already deployed"
else
  # with a buffer key of our own the CLI prints no recovery phrase, and a run that stops half way resumes here
  newkey "$KEYS/devnet-buffer.json"
  # a public RPC drops most of an upload sent all at once, so a buffer left by an earlier run is filled slowly first
  if exists "$(address "$KEYS/devnet-buffer.json")"; then
    node sdk/scripts/buffer-upload.mjs "$RPC" target/deploy/underpar.so "$KEYS/devnet-buffer.json" "$PAYER"
  fi
  # shellcheck disable=SC2086
  "$DEPLOYER" program deploy -u "$RPC" --keypair "$PAYER" --program-id "$PROGRAM_KEY" --buffer "$KEYS/devnet-buffer.json" \
    ${UNDERPAR_DEPLOY_FLAGS:-} target/deploy/underpar.so
fi

step "test wallets"
for name in devnet-smoke-maker devnet-smoke-taker; do
  newkey "$KEYS/$name.json"
  WALLET=$(address "$KEYS/$name.json")
  if ! exists "$WALLET"; then
    solana transfer -u "$RPC" --keypair "$PAYER" --allow-unfunded-recipient "$WALLET" "$SMOKE_SOL" > /dev/null
  fi
  for mint in "$LOCKED" "$PUBLIC"; do
    token create-account "$mint" --owner "$WALLET" > /dev/null 2>&1 || true
    ACCOUNT=$(spl-token -u "$RPC" address --verbose --token "$mint" --owner "$WALLET" | awk '/Associated token address/ {print $NF}')
    token mint "$mint" 100 "$ACCOUNT" --mint-authority "$ISSUER_KEY" > /dev/null
  done
  echo "$WALLET funded"
done

step "place, fill and cancel on the deployed program"
node sdk/scripts/devnet-smoke.mjs "$RPC" "$PROGRAM_ID" "$LOCKED" "$PUBLIC" "$KEYS" "$KEYS/devnet-smoke.json"

step "remove the upgrade authority"
authority() { "$DEPLOYER" program show -u "$RPC" "$PROGRAM_ID" | awk '/^Authority:/ {print $2}'; }
if [ "$(authority)" != "none" ]; then
  "$DEPLOYER" program set-upgrade-authority -u "$RPC" --keypair "$PAYER" "$PROGRAM_ID" --final > /dev/null
fi
[ "$(authority)" = "none" ] || fail "the program still has an upgrade authority: $(authority)"
echo "none: the program can no longer be changed or closed"

step "addresses"
node -e '
const [out, cluster, rpcUrl, programId, lockedMint, publicMint, issuer, smoke] = process.argv.slice(1);
const fs = require("fs");
const record = {
  cluster, rpcUrl, deployed: true, programId, upgradeAuthority: null, lockedMint, publicMint,
  mockIssuer: issuer, tokenProgram: "'"$TOKEN_2022"'", proof: JSON.parse(fs.readFileSync(smoke, "utf8")),
};
fs.writeFileSync(out, JSON.stringify(record, null, 2) + "\n");
console.log(fs.readFileSync(out, "utf8"));
' "$OUT" "${UNDERPAR_CLUSTER_NAME:-devnet}" "$RPC" "$PROGRAM_ID" "$LOCKED" "$PUBLIC" "$ISSUER" "$KEYS/devnet-smoke.json"
echo "written to $OUT"
echo "mint the mock pair to any address with scripts/devnet-mint.sh <address>"
