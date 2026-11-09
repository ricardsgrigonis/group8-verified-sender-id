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

# GitHub-hosted runners and container user 1000 may be different users.
# The generated parent can be owned by user 1000 with no write access for
# the host runner. Docker's -v bind syntax creates the *API directory only*
# when missing; unlike a bind of the generated parent, it does not expose
# validator keys or the verifier signing identity to this helper.
if [[ -L "$api_dir" || ( -e "$api_dir" && ! -d "$api_dir" ) ]]; then
  echo "API fixture path is not a regular directory; inspect it before proceeding." >&2
  exit 1
fi
docker run --rm --network none --user 0:0 --entrypoint /bin/sh \
  --volume "$api_dir:/fixture-api:rw" \
  node:26.13.0-bookworm-slim -ec \
  'chown 1000:1000 /fixture-api && chmod 700 /fixture-api'

echo "Prepared restricted local API fixture directory; validator keys remain unmounted."
