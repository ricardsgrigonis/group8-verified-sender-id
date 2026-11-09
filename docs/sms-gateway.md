# M1 academic SMS gateway — operator-local DB decisions

This integration slice connects a simulated SMS ingress to the **existing live
Besu → PostgreSQL** operator snapshots. It intentionally uses a small built-in
Node.js HTTP adapter while NestJS dependencies and a **validated frozen
pnpm-lock.yaml** are prepared. **It is not yet a NestJS service.** The
authentication/policy core is transport independent and has separate tests.

The gateway does not submit one transaction per SMS, query Besu for each SMS,
perform real eParaksts/KYB checks, or connect to a telecom operator.

## Architecture

1. An isolated, local-only fixture generator signs two real Besu transactions:
   register a new **ACTIVE** synthetic Sender ID, and grant Aggregator A access.
   The previous end-to-end contract smoke's Sender ID was already revoked and
   cannot serve as a positive delivery example.
2. The three existing workers independently ingest these Besu events into
   their own logically partitioned PostgreSQL snapshots. The fixture script
   also inserts **two active off-chain test customer accounts** associated
   with Aggregator A, but grants this Sender ID to **only one**.
3. The gateway accepts a sender name and two **distinct authentication
   headers**; it verifies each locally configured SHA-256 bearer-token digest
   and maps them to separate, trusted aggregator/client principal IDs. The
   caller cannot supply IDs in the request JSON.
4. The API reads the requested operator's PostgreSQL snapshot and active
   client grants and calls the **same** tested M1 `evaluateSms` policy. It
   returns an `ALLOW` or `BLOCK` decision, reason and snapshot block height.

**Trust boundaries:** The fixture generator has **only** a locally mounted verifier
signing key, deployed-contract record, restricted fixture directory and SQL
access, but the `sms-api` container **does not** receive a signing key,
validator keys or the deployment file. The
API mounts only *credential SHA-256 hashes*, not raw test bearer tokens.
The one-off smoke test container receives the raw local tokens. Raw tokens
and fixture metadata live under gitignored `infra/besu/generated/api/`.
All services are academic simulations.

## Prerequisites

- Application branch `milestone/m1`, latest commit pulled.
- Four Besu QBFT validators healthy, the real SenderRegistry deployed,
  and `infra/besu/generated/deployment.json` retained.
- PostgreSQL 18.6 running, migration `002_operator_sync.sql` applied.
- LMT, Tele2 and Bite synchronizers working; `sync-db-smoke` already passed.
- Freshly rebuilt `trusted-sender-contracts:dev` and
  `trusted-sender-sync:dev` images with the new `apps/sms-gateway/` code.

Do not delete any Besu validator or PostgreSQL volume, regenerate role keys,
or run `docker compose down -v`.

## Build latest images

On ordinary trusted-CA networks:

```bash
docker compose build hardhat-node
docker buildx build --load -f infra/docker/sync.Dockerfile \
  -t trusted-sender-sync:dev .
```

On a workplace Fortinet HTTPS inspection network, use the **previously
successful locally approved CA as a BuildKit secret**, instead of
`docker compose build hardhat-node`:

```bash
docker buildx build --load \
  --secret id=work_ca,src="$HOME/certs/Fortinet_CA_SSL.cer" \
  -f infra/docker/contracts.Dockerfile \
  -t trusted-sender-contracts:dev .
docker buildx build --load -f infra/docker/sync.Dockerfile \
  -t trusted-sender-sync:dev .
```

If `apt-get` cannot access signed repositories, fix Docker's network trust
without disabling TLS or Debian package-signature verification.

### Verify the Besu fixture's ethers dependency before seeding

pnpm keeps packages' dependencies isolated. The academic chain-writing fixture
tools (`seed-fixture.mjs` and `revocation-smoke.mjs`) now import ethers
through `apps/sms-gateway/chain-ethers.mjs`, which resolves the **existing**
dependency installed under `packages/contracts`. No new npm package or
lockfile update is needed. The **contracts Dockerfile fails its build** if
the fixture import no longer resolves.

After rebuilding **both** Docker images, verify this without touching the
database or blockchain:

```bash
docker run --rm --network none trusted-sender-sync:dev \
  node --input-type=module -e 'import("./apps/sms-gateway/chain-ethers.mjs").then(m => { if (!m.version.startsWith("6.")) throw new Error("Unexpected ethers version"); console.log("PASS: fixture ethers resolves from contracts workspace"); })'
```

If an older local image reports `ERR_MODULE_NOT_FOUND: Cannot find package
'ethers' imported from apps/sms-gateway/seed-fixture.mjs`, the image was built
before this fix. `git pull --ff-only`, rebuild
`trusted-sender-contracts:dev` **first**, then rebuild
`trusted-sender-sync:dev`, and rerun the import check. The import error
occurs before any registration transaction is submitted, so it cannot
partially register a sender; keep the already prepared API fixture directory.

## 1. Validate combined Compose configuration

Every command below should combine all current M1 overlay files:

```bash
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml -f compose.api.yaml \
  config --quiet
```

## 2. Seed one active on-chain sender and test customer grants

Prepare the **separate restricted API fixture folder first**. This does
not touch validator volumes or keys. It is necessary because the seeding
container now mounts only the API data directory and the **single** verifier
key/deployment record, not the entire Besu-generated directory:

```bash
bash scripts/api-fixture-init.sh
```

```bash
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml -f compose.api.yaml \
  --profile besu --profile db --profile sync --profile api \
  run --rm api-fixture-seed
```

Expected `PASS: created ACTIVE synthetic Sender ID ...`. This is an
actual **Besu transaction**, not a synthetic in-memory event. The script
creates only local synthetic client-account rows and random, untracked API
test secrets. Re-running after success retains the fixture. If the process
fails between the on-chain transaction and writing the local fixture, inspect
the logs rather than manually deleting blockchain/DB state.

## 3. Start the API and verify HTTP health

```bash
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml -f compose.api.yaml \
  --profile besu --profile db --profile sync --profile api \
  up -d --wait sms-api
```

The API is published **only on localhost** at
`http://127.0.0.1:13000`. Test:

```bash
curl -fsS http://127.0.0.1:13000/healthz
```

The route `POST /v1/operators/{LMT|Tele2|Bite}/sms-check` accepts only
JSON `{"senderId":"EXAMPLE"}` plus `Authorization: Bearer <aggregator_token>`
and `X-Client-Authorization: Bearer <client_token>` headers.

**Do not paste test bearer credentials into chat or shell screenshots.**
The CLI smoke below reads them from a local, untracked file. Extra
`aggregatorId` or `clientAccountId` claims in the request JSON are
rejected with HTTP 400, not treated as an identity.

## 4. Run independent HTTP/policy acceptance tests

```bash
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml -f compose.api.yaml \
  --profile besu --profile db --profile sync --profile api \
  run --rm api-smoke
```

The script waits for asynchronous propagation of the *new active sender*
through all three operators and asserts:

- LMT, Tele2 and Bite each return **ALLOW** for the authorised aggregator
  plus the separately granted customer account.
- A different **authenticated but unauthorised aggregator** returns
  `BLOCK/AGGREGATOR_NOT_AUTHORISED`.
- A different **authenticated but ungranted client** at the authorised
  aggregator returns `BLOCK/CLIENT_NOT_AUTHORISED`.
- An unknown aggregator token returns
  `BLOCK/AGGREGATOR_UNAUTHENTICATED`.
- A missing client token returns `BLOCK/CLIENT_UNAUTHENTICATED`.
- Attempted client identity spoofing in the body returns HTTP 400.

Expected last line:

```text
PASS: real local DB-backed SMS ALLOW/BLOCK and independent aggregator/client credentials.
```

For offline policy/credential tests (no Docker, network or database needed):

```bash
node --experimental-strip-types --test apps/sms-gateway/*.test.mjs
```

The offline suite covers both the framework-independent policy bridge and
the real Node HTTP request handler, including forged account claims, malformed
JSON, oversized payloads and a forced database read failure that must return
HTTP 503 with an explicit `BLOCK/SNAPSHOT_UNAVAILABLE` decision.

## 5. Live revocation, propagation delay, stale-cache and recovery

This is a **separate** synthetic Sender ID from the active sender used in the
regular `api-smoke`. Running the revocation test does not revoke the main
working SMS fixture. It uses the same locally generated test identities and
is designed to demonstrate the presentation's asynchronous operator behavior.

**Only after `api-smoke` passes**, run these from WSL:

```bash
DC=(docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml -f compose.api.yaml \
  --profile besu --profile db --profile sync --profile api)

# Register a separate ACTIVE R8... Sender ID on real Besu. Wait until all
# three operators independently answer ALLOW for the granted client.
"${DC[@]}" run --rm api-revocation-smoke prepare

# Freeze ONLY Tele2's local registry view; LMT and Bite keep synchronising.
"${DC[@]}" stop sync-tele2

# Real on-chain revocation:
# - LMT and Bite must eventually BLOCK / SENDER_REVOKED.
# - Stopped Tele2 briefly ALLOWs on its old snapshot.
# - After the freshness timeout, stopped Tele2 BLOCKs / SNAPSHOT_STALE.
"${DC[@]}" run --rm api-revocation-smoke revoke

# Restart only Tele2 and verify it catches up from its persisted block and
# switches to BLOCK / SENDER_REVOKED.
"${DC[@]}" start sync-tele2
"${DC[@]}" run --rm api-revocation-smoke recover
```

The stale-cache phase takes at least the remaining freshness period (normally
**up to 60 seconds**). The `revoke` phase requires Tele2's cache to be
fresh when stopped, so run it immediately after `stop sync-tele2`.
If it fails before the revocation transaction because Tele2 was already
stale, restart/catch up Tele2, then stop it again; **do not regenerate**
validator state or credentials.

If `revoke` fails after a successful on-chain revocation, do not blindly run
it again. Its local `revocation-test.json` records the irreversible test
transaction. Inspect logs and recovery instead. All files stay in the
gitignored development fixture directory.

Successful output is:

```text
PASS: separate active revocation-test sender ... authorised on all three operator caches.
PASS: actual chain revocation propagated to two operators; stopped Tele2 eventually failed closed.
PASS: stopped operator recovered its persisted cursor and rejects revoked Sender ID.
```

This checks actual **temporal divergence and fail-closed caching**, not
synchronous cross-operator revocation or real telecom SMS delivery.

## Limits / next steps

- **Transport:** this is a working dependency-free Node HTTP adapter; the
  actual NestJS app, dependency pins and frozen lockfile must be added before
  treating M1 backend requirements as fulfilled.
- **Authentication:** 256-bit opaque bearer tokens locally provisioned into
  two allowlists for an academic simulation. Real telecom-grade identity,
  key rotation, tenant onboarding, mTLS and verifiable aggregator-to-client
  bindings are not implemented. Client grants are trusted off-chain
  PostgreSQL rows checked independently of on-chain aggregator permissions.
- **Performance:** a fresh `psql` subprocess per SMS request is acceptable
  for a demo but must be replaced with a pooled DB client.
- **Failure modes:** stale local snapshots fail closed via existing policy;
  unavailable DB reads return an HTTP 503, never `ALLOW`. A full automated
  revocation propagation/failover test and forced mid-transaction PostgreSQL
  rollback remain outstanding.

Never claim a sender's authenticated name proves that its SMS text is safe or
that operator caches update immediately.
