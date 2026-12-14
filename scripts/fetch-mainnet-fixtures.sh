#!/usr/bin/env bash
set -euo pipefail

RPC=${RPC:-https://api.mainnet-beta.solana.com}
OUT="$(cd "$(dirname "$0")/.." && pwd)/programs/underpar/tests/fixtures"
mkdir -p "$OUT"

TOKEN_2022=TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb
mints=(
  Pren1FvFX6J3E4kXhJuCiAD5aDmGEb7qJRncwA8Lkhw
  PreANxuXjsy2pvisWWMNB6YaJNzr7681wJJr2rHsfTh
  ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe
  SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb
)

solana program dump -u "$RPC" "$TOKEN_2022" "$OUT/token_2022.so" >/dev/null

# the dump is zero padded to the allocated size; the image ends with its section headers
field() { od -An -t "$1" -j "$2" -N "$3" "$OUT/token_2022.so" | tr -d ' '; }
truncate -s $(($(field u8 40 8) + $(field u2 58 2) * $(field u2 60 2))) "$OUT/token_2022.so"

for mint in "${mints[@]}"; do
  sleep 2
  solana account -u "$RPC" "$mint" --output json --output-file "$OUT/$mint.json" >/dev/null
done

sleep 2
solana epoch-info -u "$RPC" --output json > "$OUT/epoch.json"
(cd "$OUT" && sha256sum token_2022.so ./*.json > SHA256SUMS && cat SHA256SUMS)
