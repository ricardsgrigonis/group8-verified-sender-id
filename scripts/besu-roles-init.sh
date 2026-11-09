#!/usr/bin/env bash
# Generate two independent, disposable signing identities for an existing Besu QBFT lab.
# This does not alter validator identities, genesis, or persistent blockchain data.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NETWORK="$ROOT/infra/besu/generated"
ROLES="$NETWORK/roles"

if [[ ! -f "$NETWORK/genesis.json" || ! -f "$ROOT/.env.besu" ]]; then
  echo "Initialize the Besu validator network first: bash scripts/besu-init.sh" >&2
  exit 1
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "OpenSSL is required to generate disposable local signing keys." >&2
  exit 1
fi

if [[ -f "$ROLES/admin.key" && -f "$ROLES/verifier.key" ]]; then
  echo "Existing local admin/verifier keys retained. Do not regenerate keys for a deployed registry."
  exit 0
fi

if [[ -e "$ROLES/admin.key" || -e "$ROLES/verifier.key" ]]; then
  echo "Incomplete local signing identities. Inspect $ROLES before proceeding." >&2
  exit 1
fi

umask 077
mkdir -p "$ROLES"
# An EVM signing key is a 32-byte secp256k1 scalar. With uniform random bytes
# the chance of an invalid scalar is negligible; ethers validates the key on use.
for role in admin verifier; do
  openssl rand -hex 32 > "$ROLES/$role.key"
  chmod 600 "$ROLES/$role.key"
done

# The contracts Docker image runs as UID 1000. GitHub-hosted Linux runners
# may use another UID; grant only that container user ownership of the test
# secrets and the deployment-record folder. No change on normal UID 1000 WSL.
if [[ "$(id -u)" != "1000" || "$(id -g)" != "1000" ]]; then
  docker run --rm --user 0:0 --entrypoint /bin/sh \
    --volume "$NETWORK:/generated:rw" \
    node:26.13.0-bookworm-slim -ec \
    'chown 1000:1000 /generated /generated/roles /generated/roles/*.key; chmod 700 /generated/roles; chmod 600 /generated/roles/*.key'
fi

echo "Created two independent local-only test signing identities under infra/besu/generated/roles/."
echo "These are untracked private keys. Never upload, commit, screenshot or reuse them on public networks."
