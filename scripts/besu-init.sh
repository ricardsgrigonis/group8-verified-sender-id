#!/usr/bin/env bash
# Generate a new local QBFT genesis and four validator identities.
# This script is intentionally one-time: do not overwrite identities of a running chain.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BESU_DIR="$ROOT/infra/besu"
OUTPUT="$BESU_DIR/generated"
NETWORK="$OUTPUT/network-files"
ENV_FILE="$ROOT/.env.besu"
IMAGE="hyperledger/besu:26.11.0"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is required. Install Docker Engine or Docker Desktop with WSL integration." >&2
  exit 1
fi

if [[ -d "$OUTPUT" || -e "$ENV_FILE" ]]; then
  if [[ -f "$OUTPUT/genesis.json" && -f "$OUTPUT/validators/lmt/key" && -f "$OUTPUT/validators/tele2/key" && -f "$OUTPUT/validators/bite/key" && -f "$OUTPUT/validators/verifier/key" && -f "$ENV_FILE" ]]; then
    echo "Besu network identities already exist; keeping genesis and validator keys unchanged."
    echo "To start the network, follow docs/besu-qbft.md."
    exit 0
  fi
  # A failed image pull can leave only the empty parent folder. It is safe to
  # retry in that case; never overwrite generated keys or an existing .env.besu.
  if [[ -d "$OUTPUT" && ! -e "$ENV_FILE" && -z "$(find "$OUTPUT" -mindepth 1 -print -quit)" ]]; then
    echo "Previous attempt left an empty generated directory; retrying safely."
  else
    echo "Partial Besu network initialization found. Inspect $OUTPUT and $ENV_FILE." >&2
    echo "Do not regenerate while validator data volumes contain blockchain history." >&2
    exit 1
  fi
fi

mkdir -p "$OUTPUT"
echo "Generating QBFT genesis and validator keys with $IMAGE..."
docker run --rm \
  --user "$(id -u):$(id -g)" \
  --entrypoint /opt/besu/bin/besu \
  --volume "$BESU_DIR:/network:rw" \
  --workdir /network \
  "$IMAGE" operator generate-blockchain-config \
  --config-file=/network/qbft-config.json \
  --to=/network/generated/network-files \
  --private-key-file-name=key

if [[ ! -s "$NETWORK/genesis.json" ]]; then
  echo "Besu did not create the expected genesis.json." >&2
  exit 1
fi

mapfile -t key_dirs < <(find "$NETWORK/keys" -mindepth 1 -maxdepth 1 -type d -name '0x*' | LC_ALL=C sort)
names=(lmt tele2 bite verifier)
if [[ "${#key_dirs[@]}" -ne "${#names[@]}" ]]; then
  echo "Expected 4 Besu validator identities; got ${#key_dirs[@]}." >&2
  exit 1
fi

cp "$NETWORK/genesis.json" "$OUTPUT/genesis.json"
for i in "${!names[@]}"; do
  source_dir="${key_dirs[$i]}"
  name="${names[$i]}"
  if [[ ! -s "$source_dir/key" || ! -s "$source_dir/key.pub" ]]; then
    echo "Missing private/public key in generated identity $source_dir." >&2
    exit 1
  fi
  mkdir -p "$OUTPUT/validators/$name"
  cp "$source_dir/key" "$OUTPUT/validators/$name/key"
  cp "$source_dir/key.pub" "$OUTPUT/validators/$name/key.pub"
  chmod 600 "$OUTPUT/validators/$name/key"
  printf '%s validator: %s\n' "$name" "$(basename "$source_dir")"
done

# The official Besu Docker entrypoint starts the node as UID/GID 1000.
# A GitHub-hosted runner may use a different UID; keep keys private but readable
# by the node without requiring host sudo. On a normal WSL UID 1000, no action is needed.
if [[ "$(id -u)" != "1000" || "$(id -g)" != "1000" ]]; then
  docker run --rm --user 0:0 --entrypoint /bin/sh \
    --volume "$OUTPUT/validators:/validator-keys:rw" \
    "$IMAGE" -ec 'for f in /validator-keys/*/key; do chown 1000:1000 "$f"; chmod 600 "$f"; done'
fi

# Enode IDs use the uncompressed public key without 0x prefix.
# The first validator has a fixed IP in the isolated Compose network; no DNS extension is needed.
public_key="$(tr -d '\r\n[:space:]' < "$OUTPUT/validators/lmt/key.pub")"
public_key="${public_key#0x}"
# Accept both 64-byte X||Y and 65-byte 04||X||Y public key encodings.
if [[ "${#public_key}" -eq 130 && "${public_key:0:2}" == "04" ]]; then
  public_key="${public_key:2}"
fi
if [[ ! "$public_key" =~ ^[a-fA-F0-9]{128}$ ]]; then
  echo "Unexpected generated Besu key.pub format; cannot construct bootnode URL." >&2
  exit 1
fi

{
  printf 'BESU_BOOTNODE_ENODE=enode://%s@172.29.188.11:30303\n' "$public_key"
  printf 'BESU_RPC_PORT=18545\n'
} > "$ENV_FILE"

chmod 600 "$ENV_FILE"
echo "Created local QBFT genesis, four validator identities and .env.besu."
echo "Private keys are untracked and must never be committed."
