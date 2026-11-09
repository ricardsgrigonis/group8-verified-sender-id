#!/usr/bin/env bash
# Prepare a private, untracked writable directory for academic SMS test files.
# The seeding/revocation containers must NOT mount the parent Besu-generated
# directory: that parent contains QBFT validator identities and signing keys.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
generated="$root/infra/besu/generated"
api_dir="$generated/api"

# Only test host-readable deployment metadata here. On GitHub Actions the
# role-key directory is intentionally mode 0700 and owned by container UID
# 1000, while the host runner has a different UID. A host-side -f test on
# verifier.key would incorrectly report the key missing (permission denied).
# The seed container validates the mounted verifier key under UID 1000.
if [[ ! -f "$generated/deployment.json" ]]; then
  echo "First deploy SenderRegistry to Besu (deployment.json is missing)." >&2
  exit 1
fi

umask 077
mkdir -p "$api_dir"

# The Node tool image runs as uid 1000. GitHub runners may have a different
# host uid. Only reassign this *specific* API data directory, never validator
# or verifier keys; do not chmod/copy any secret file or reset blockchain data.
if [[ "$(stat -c '%u' "$api_dir")" != "1000" ]]; then
  docker run --rm --user 0:0 --entrypoint /bin/sh \
    --volume "$api_dir:/fixture-api:rw" \
    node:26.13.0-bookworm-slim -ec \
    'chown 1000:1000 /fixture-api && chmod 700 /fixture-api'
else
  chmod 700 "$api_dir"
fi

echo "Prepared restricted local API fixture directory; validator keys remain unmounted."
