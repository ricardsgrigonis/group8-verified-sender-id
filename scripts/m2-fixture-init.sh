#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fixture="$root/infra/besu/generated/m2"
[[ -f "$root/infra/besu/generated/deployment.json" ]] || {
  echo "Deploy the local Besu SenderRegistry first." >&2
  exit 1
}
if [[ -L "$fixture" || ( -e "$fixture" && ! -d "$fixture" ) ]]; then
  echo "M2 fixture path is not a regular directory." >&2
  exit 1
fi
docker run --rm --network none --user 0:0 --entrypoint sh \
  -v "$fixture:/fixture" node:26.13.0-bookworm-slim -ec 'chown 1000:1000 /fixture && chmod 700 /fixture'
# Lock the directory while initializing or checking the pair. All reads and
# exclusive file creation run under the same UID as the API and smoke test.
docker run --rm --network none --user 1000:1000 --workdir /fixture --entrypoint flock \
  --volume "$fixture:/fixture:rw" --volume "$root/scripts/m2-fixture.mjs:/init.mjs:ro" \
  node:26.13.0-bookworm-slim /fixture node /init.mjs
echo "Synthetic M2 credentials available in the untracked fixture directory."
