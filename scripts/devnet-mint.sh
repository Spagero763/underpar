#!/usr/bin/env bash
set -euo pipefail

# Mints the devnet mock pair to an address: [amount] tokens of each mint, default 100. A locked token is
# ten share-equivalents, a public token is one share. Uses the mock issuer key that scripts/devnet-setup.sh
# left in .keys/; the payer covers fees and the rent of the two token accounts.

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEYS=${UNDERPAR_KEYS_DIR:-$ROOT/.keys}
RPC=${UNDERPAR_DEVNET_RPC:-https://api.devnet.solana.com}
PAYER=${UNDERPAR_PAYER:-$(solana config get keypair | sed 's/^Key Path: //')}

if [ $# -lt 1 ]; then
  echo "usage: scripts/devnet-mint.sh <address> [tokens of each mint, default 100]" >&2
  exit 1
fi
WALLET=$1
AMOUNT=${2:-100}
[ -f "$KEYS/devnet-issuer.json" ] || { echo "no mock issuer key in .keys: run scripts/devnet-setup.sh first" >&2; exit 1; }

for name in devnet-locked-mint devnet-public-mint; do
  MINT=$(solana address -k "$KEYS/$name.json")
  spl-token -u "$RPC" --fee-payer "$PAYER" create-account "$MINT" --owner "$WALLET" > /dev/null 2>&1 || true
  ACCOUNT=$(spl-token -u "$RPC" address --verbose --token "$MINT" --owner "$WALLET" | awk '/Associated token address/ {print $NF}')
  spl-token -u "$RPC" --fee-payer "$PAYER" mint "$MINT" "$AMOUNT" "$ACCOUNT" --mint-authority "$KEYS/devnet-issuer.json" > /dev/null
  echo "$AMOUNT of $MINT minted to $WALLET"
done
