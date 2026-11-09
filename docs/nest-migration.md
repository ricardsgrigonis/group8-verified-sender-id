# M1 NestJS migration: staged, reproducible, and reversible

**Implementation status: staged on `milestone/m1`; NOT yet Docker accepted.**
This guide describes the separate NestJS adapter and the exact release gates.
The existing working `sms-api` remains the default throughout the migration.
No Besu keys, operator database volume, or raw SMS credentials are changed.

The goal is to replace process-per-request `psql` with a bounded
**`pg.Pool`** and use a real NestJS module/controller/service layer while
preserving the previously verified **independent aggregator and client
authentication and the identical ALLOW/BLOCK policy**. The controller reads
only the operator's local PostgreSQL projection. It does not query Besu per
SMS. This is still an academic simulation, not real mobile operator ingress.

## Files and boundaries

- `integrations/nest-api/`: isolated NestJS 12 / TypeScript 7 project,
  separate package manifest and separate `pnpm-lock.yaml` once generated.
- `src/snapshot.service.ts`: `pg.Pool` (maximum eight connections),
  `$1`-parameterized operator-scoped PostgreSQL snapshot query,
  bounded connection/query timeouts, shutdown cleanup.
- `src/sms.service.ts`: calls the **same** `decideSms` policy from
  `apps/sms-gateway/gateway.mjs`. Its identities still come from
  two independent digest-only bearer credential allowlists, never from
  caller-submitted `aggregatorId` or `clientAccountId` fields.
- `src/sms.controller.ts`: `POST /v1/operators/:operator/sms-check`,
  `GET /healthz`, `GET /readyz`; readiness queries PostgreSQL.
- `compose.nest.yaml`: separate `sms-api-nest` on **localhost port 13001**.
  The established `sms-api` stays on **localhost port 13000**.
- `nest-api-smoke`: reuses the full live LMT/Tele2/Bite SMS ALLOW/BLOCK
  smoke without registering a new Sender ID or revoking an existing one.

The NestJS container receives only PostgreSQL connection settings and
`infra/besu/generated/api/credentials.json` (credential **digests**). It
must not mount `secrets.json`, validator keys, the verifier key or Besu RPC.

## 1. Generate a SEPARATE pnpm lockfile in a standard-network Docker build

`integrations/nest-api/pnpm-lock.yaml` is a **required, reviewed source
artifact**. Do not create an empty placeholder or guess package integrity
hashes. The existing root `pnpm-lock.yaml` must remain unchanged.

From repository root in WSL, after `git switch milestone/m1` and a clean
`git pull --ff-only`:

```bash
docker buildx build \
  --target nest-lock \
  --output type=local,dest=./integrations/nest-api \
  -f infra/docker/nest-lock.Dockerfile .
```

**Expected:** the file `integrations/nest-api/pnpm-lock.yaml` is generated
with a real `lockfileVersion`, the pinned `@nestjs/*`, `pg`, TypeScript,
and package integrity resolutions. `pnpm` runs inside the build; there is
no need for globally installed pnpm in WSL.

Inspect it before committing:

```bash
git status --short
git diff --no-index /dev/null integrations/nest-api/pnpm-lock.yaml | head -n 80
```

A nonzero exit from the last `git diff --no-index` is normal because the
file is new. Confirm it contains **no credentials, local paths or private
registry URLs**. The root `pnpm-lock.yaml` should show no changes.

This first generation is a setup step; **a frozen build is mandatory** for
M1 acceptance, so the generated lockfile must be reviewed and committed to
`milestone/m1` before the migration is accepted. No certificate is part
of this repository or Docker build.

The optional GitHub Actions workflow
[`M1 NestJS candidate preflight`](../.github/workflows/m1-nest-preflight.yml)
also generates the lockfile on a clean runner, attempts the complete frozen
NestJS TypeScript build, and uploads the generated file as the
`nest-lockfile-candidate` artifact for **explicit review**. The artifact
is not committed automatically. A successful *preflight* is useful evidence,
but does **not** imply a passing live PostgreSQL/SMS integration test.

## 2. Build the pinned NestJS application

Once the separate lockfile exists:

```bash
docker buildx build --load \
  -f infra/docker/nest-api.Dockerfile \
  -t trusted-sender-nest:dev .
```

**Expected:** `pnpm install --frozen-lockfile`, `pnpm build` (TypeScript
compilation), and `test -s integrations/nest-api/dist/main.js` all succeed.
A missing or mismatched lockfile, unresolved imports, or a TypeScript error is
a **release blocker**; do not switch the live `sms-api` image as a shortcut.

## 3. Run NestJS in parallel with the proven HTTP adapter

The original Besu network, PostgreSQL, independent sync workers and primary
ACTIVE `G8...` fixture must already be running and have passed
`api-smoke`. Do **not** rerun `api-fixture-seed` solely for NestJS.

```bash
DN=(docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml -f compose.api.yaml \
  -f compose.nest.yaml \
  --profile besu --profile db --profile sync --profile api --profile nest)

"${DN[@]}" config --quiet
"${DN[@]}" up -d --wait sms-api-nest
curl -fsS http://127.0.0.1:13001/healthz
curl -fsS http://127.0.0.1:13001/readyz
"${DN[@]}" run --rm nest-api-smoke
```

**Expected:** NestJS becomes `Healthy`; `readyz` responds `{"status":
"ready"}`; `nest-api-smoke` shows three `ALLOW` results for the separately
authorised aggregator/client followed by the same explicit unauthorised
aggregator, ungranted customer, unknown/missing principal `BLOCK` cases
and forged-body HTTP 400 as the original `api-smoke`. No extra chain
registrations are needed.

For diagnostics:

```bash
"${DN[@]}" logs --tail=100 sms-api-nest
```

If NestJS fails, **leave `sms-api` running**. It already passed all
earlier acceptance tests and is unaffected by this optional overlay.

## 4. Verify no regression in the original API

```bash
"${DN[@]}" run --rm api-smoke
"${DN[@]}" run --rm nest-api-smoke
```

Both must pass against the **same persisted operator snapshots and test
accounts**. Check that NestJS preserves `SNAPSHOT_STALE`, 
`SENDER_REVOKED`, missing principal and database outage behavior as
documented in [M1 acceptance guide](m1-acceptance-and-business-guide.md).
A health endpoint alone is not sufficient.

## Business meaning

The framework migration should not change **who is allowed to use a sender
name**. It changes how the API is structured and how PostgreSQL queries are
executed. A bounded connection pool avoids spawning a separate PostgreSQL
CLI process per SMS attempt; parameterized queries avoid interpolating user
input into SQL. This improves the engineering baseline but does not, by
itself, prove specific throughput, latency, availability or production
suitability. Only benchmark data could substantiate those claims.

## Explicit acceptance status

- [x] Existing Node HTTP policy, operator synchronization and live revocation
  behavior verified in WSL Docker
- [x] NestJS source module, controllers, credential adapter and pooled query
  added as a parallel migration candidate
- [ ] Separate `integrations/nest-api/pnpm-lock.yaml` generated and reviewed
- [ ] Frozen Nest Docker image built successfully
- [ ] NestJS `readyz` and **real** `nest-api-smoke` passed
- [ ] Existing `api-smoke` still passed after the migration build
- [ ] Combined CI outcome verified and M1 acceptance completed

Until all required boxes are checked, **M1 is not complete** and the
NestJS service must not silently replace the proven Node adapter.
