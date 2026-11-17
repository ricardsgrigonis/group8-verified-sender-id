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
docker run --rm --network none --user 1000:1000 --entrypoint node \
  -v "$fixture:/fixture" node:26.13.0-bookworm-slim --input-type=module -e '
import { randomBytes, createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const tokensFile = "/fixture/tokens.json";
const credentialsFile = "/fixture/credentials.json";
if (existsSync(tokensFile) && existsSync(credentialsFile)) process.exit(0);
const ids = ["applicant-a", "applicant-b", "reviewer-a", "reviewer-b"];
const tokens = existsSync(tokensFile) ? JSON.parse(readFileSync(tokensFile)) :
  Object.fromEntries(ids.map(id => [id, randomBytes(32).toString("hex")]));
const hashes = Object.fromEntries(ids.map(id => [
  id, createHash("sha256").update(tokens[id]).digest("hex"),
]));
if (!existsSync(tokensFile)) writeFileSync(tokensFile, JSON.stringify(tokens), { flag: "wx", mode: 0o600 });
writeFileSync(credentialsFile, JSON.stringify(hashes), { flag: "wx", mode: 0o600 });
'
echo "Synthetic M2 credentials available in the untracked fixture directory."
