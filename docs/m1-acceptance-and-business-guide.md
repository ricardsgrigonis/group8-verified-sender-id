# M1 acceptance testing and business interpretation

**Status (2026-11-09): M1 ACCEPTED by the project owner after green CI and a successful self-reported local WSL/Docker walkthrough.**
The four-validator Besu network, PostgreSQL event synchronization and recovery,
SMS ALLOW/BLOCK, deliberate SQL rollback, NestJS pooled query adapter, and actual
on-chain revocation plus cache-staleness recovery passed in the developer's WSL
and/or clean GitHub Actions environments.

**Final pre-signoff CI evidence at application commit `cdeff70d69a5fdf3332d1c542636e39a5f639429`:**
- [Contract tests: all five jobs passed](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/42699727149)
- [Full Besu/Postgres/authenticated SMS/NestJS/revocation integration passed](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/42699726456)
- [Frozen NestJS preflight passed](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/42699726476)

**Earlier technical implementation evidence at commit `f2450e47`:**
- [Contract tests (all five jobs green)](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/42698434535)
- [Full M1 live Besu/Postgres/SMS/NestJS/revocation workflow (green)](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/42698434530)
- [Reproducible frozen NestJS lockfile preflight (green)](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/42697990625)

This is **not a production release**. The project owner explicitly approved
M1 acceptance and a merge into `main` in the 2026-11-09 project discussion,
**after reporting that the full local test flow passed without errors**.
The local walkthrough result is a **user report**; raw terminal logs were not
provided to this repository. The final documentation-only commit must receive
fresh passing CI before the milestone PR is merged using **Create a merge commit**
(never squash or rebase the milestone history).

This is the canonical **"how to test M1 and what it means for the business"**
document. It is intended for a technical reviewer, lecturer, or another team
member who did **not** write the implementation. Always compare actual output
to expected output; a healthy Docker container alone is not a passing test.

## What this product demonstrates

A company can reserve a trusted SMS sender name through an authorised verifier.
A permitted SMS aggregator may route messages with that name **only for an
independently authenticated customer account with a valid off-chain grant**.
Operators LMT, Tele2 and Bite independently consume the blockchain's registry
events into their own logical PostgreSQL projections, then make **local**
`ALLOW`/`BLOCK` decisions without waiting for a blockchain query for each SMS.

The four Besu QBFT nodes, verifier, telecom brands, customers, aggregator
tokens, Postgres partitions and SMS delivery are all **academic simulations**.
This prototype does not integrate with real LMT, Tele2, Bite, eParaksts,
production KYB or SMS gateways.

## Test environment and safety rules

- Use WSL/Linux shell at the `group8-verified-sender-id` repository root.
  Select `milestone/m1` and run `git pull --ff-only`.
- Docker Engine/Compose with enough memory to run four Besu validators,
  PostgreSQL, three synchronizers and one API.
- Keep local `.env.besu`, `.env.db`, `infra/besu/generated/`,
  `deployment.json`, validator keys, verifier/admin keys and the **existing
  named volumes**. Never commit these generated files or raw test credentials.
- **Never** run `docker compose down -v`, `docker volume prune`, delete
  `infra/besu/generated`, regenerate chain keys, or add
  `--remove-orphans` to troubleshoot.
- Do not post `infra/besu/generated/api/secrets.json`, private keys, database
  passwords, or HTTP Authorization headers in screenshots or issue reports.
- Standard Dockerfiles work on ordinary networks. Keep local network-specific
  trust configuration outside the repository.

The existing, previously deployed chain **must be preserved**. The initial
genesis/deploy/startup instructions are in [Besu QBFT](besu-qbft.md),
[registry deployment](besu-contract-deploy.md), and
[database setup](postgres-setup.md). On an already running M1 lab, **do not
re-run genesis or initial registration tests** just to follow this guide.

### Common Compose command

Create one Bash array (it persists only in this shell session):

```bash
DC=(docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml -f compose.api.yaml \
  --profile besu --profile db --profile sync --profile api)
"${DC[@]}" config --quiet
```

**Pass:** Docker Compose prints no configuration errors. Do not infer that
chain/DB logic works from this check alone.

## Acceptance sequence

Run the stages **in this order**. Stop at the first unexpected failure and
capture its error output; some later stages send **irreversible** synthetic
transactions on the persistent local chain.

### A. Unit and policy tests: no blockchain or database changes

Build the shared tool image, then run its offline tests:

```bash
docker compose build hardhat-node

docker run --rm --network none trusted-sender-contracts:dev \
  node --experimental-strip-types --test apps/sms-gateway/*.test.mjs

"${DC[@]}" run --rm policy-tests
```

**Expected:** 19/19 SMS gateway/HTTP tests and 33/33 standalone policy tests
pass, with 0 failed. These assert independent identities, blocked unknown
aggregators/customers, expiry/revocation, stale snapshots, forged HTTP fields,
malformed requests, and a database outage that must fail closed.

**Business meaning:** two separate verified identities are necessary. Even
when a sender name exists and an aggregator is approved, an ungranted customer
account cannot borrow that name; unauthorised route and customer use are
rejected. The application also protects itself from accepting a request's
self-declared customer ID as proof.

### B. Database durability: real Besu events, no fresh registry transaction

Rebuild the worker image if code changed. Start the previously configured
workers; no database volume reinitialization:

```bash
docker buildx build --load -f infra/docker/sync.Dockerfile \
  -t trusted-sender-sync:dev .

"${DC[@]}" up -d --wait \
  besu-lmt besu-tele2 besu-bite besu-verifier postgres \
  sync-lmt sync-tele2 sync-bite

"${DC[@]}" run --rm sync-db-smoke
"${DC[@]}" run --rm db-rollback-smoke
```

**Expected:**
- `PASS: real Besu events and verified cursors persisted atomically for 3
  operator snapshots.`
- `PASS: PostgreSQL rejected invalid registry update; audit rows, projection
  and cursor rolled back atomically ...`

Do **not** require matching tip block numbers for all operators; they scan
asynchronously. The rollback test intentionally injects an invalid sender
status **after** an audit insert and checks that the failed statement left
the event log, registry state and cursor unchanged.

**Business meaning:** no operator should silently move its synchronization
checkpoint past a partially applied revocation/authorization event. Recovery
can replay uncommitted work rather than mistakenly treating incomplete data
as authoritative. This is **not** a full power-loss or storage-durability test.

### C. Live SMS ingress: real chain registration → each operator → HTTP

Do this **only after A and B pass**. It will create a fresh synthetic Sender
ID and off-chain grant if the fixture does not already exist. When an earlier
fixture is present, the seeding command reuses it without overwriting tokens.

```bash
bash scripts/api-fixture-init.sh
"${DC[@]}" run --rm api-fixture-seed
"${DC[@]}" up -d --wait sms-api
curl -fsS http://127.0.0.1:13000/healthz
"${DC[@]}" run --rm api-smoke
```

**Expected:** `PASS: created ACTIVE synthetic Sender ID ...` (or `PASS:
retained existing SMS demo fixture ...`), healthy API and a final line
`PASS: real local DB-backed SMS ALLOW/BLOCK and independent
aggregator/client credentials.` The detailed output must show:

| Action being tested | Expected | Business meaning |
| --- | --- | --- |
| Approved aggregator + separately granted client, LMT | `ALLOW` | Sender name is usable after verified onboarding and permissions |
| Same valid pair, Tele2 and Bite | `ALLOW` | Three operators independently consume common registry facts |
| Valid client, **wrong aggregator** | `BLOCK AGGREGATOR_NOT_AUTHORISED` | Provider cannot route without explicit sender permission |
| Valid aggregator, **client without grant** | `BLOCK CLIENT_NOT_AUTHORISED` | Aggregator cannot lend a brand to another customer |
| Unknown/missing bearer credentials | `BLOCK ...UNAUTHENTICATED` | An SMS request cannot authenticate itself |
| Caller includes a fake client ID in JSON | HTTP `400 INVALID_SMS_REQUEST` | Transport refuses identity spoofing |

The API reads **only the requested operator's own PostgreSQL snapshot**,
not the live chain for each SMS. The three snapshots can be at different
block heights; the `ALLOW` policy must still check freshness.

**Business meaning:** sender identity trust is separated from route
authorization and the real customer sending the SMS. This helps deter sender
name impersonation, but it **does not prove that an SMS message's content is
safe or non-fraudulent**.

### D. Real revocation and temporarily disconnected operator

Run only after **C** passes. This three-stage test creates a **separate**
synthetic sender and intentionally revokes it on-chain. It does not revoke
the primary active demo sender.

```bash
"${DC[@]}" run --rm api-revocation-smoke prepare

# Do not pause between stop and revoke: the test requires a fresh Tele2 cache.
"${DC[@]}" stop sync-tele2
"${DC[@]}" run --rm api-revocation-smoke revoke

# ALWAYS restore the stopped worker, even if revoke reported an error.
"${DC[@]}" start sync-tele2
"${DC[@]}" run --rm api-revocation-smoke recover
```

**Expected:**
- `prepare`: LMT, Tele2 and Bite initially **ALLOW** and final `PASS`.
- `revoke`: LMT/Bite **BLOCK SENDER_REVOKED** after reading the on-chain
  revocation. Frozen Tele2 may briefly **ALLOW** from a fresh pre-revocation
  snapshot, but then must **BLOCK SNAPSHOT_STALE** when freshness expires.
- `recover`: resumed Tele2 catches up from its stored cursor and returns
  **BLOCK SENDER_REVOKED**; final `PASS`.

**IMPORTANT:** If `revoke` fails, restore Tele2 using `start sync-tele2`
first. **Do not blindly retry** an on-chain revocation transaction; it may
already be committed. Review `infra/besu/generated/api/revocation-test.json`
locally and the container log without disclosing secrets.

**Business meaning:** revocations propagate **asynchronously**. An operator
may temporarily accept a sender whose revocation it has not learned about
yet; this is a deliberate freshness-window tradeoff, not instantaneous global
blocking. Once a cached snapshot is too old, the SMS admission policy
**fails closed** rather than trusting indefinitely stale authorisations.
This limits but does not eliminate the propagation-delay risk.

### E. NestJS + pooled PostgreSQL acceptance (RELEASE GATE — PASSED IN CI)

The NestJS migration remains **parallel** to the verified Node.js HTTP
adapter. The reviewed `integrations/nest-api/pnpm-lock.yaml`, frozen Docker
build, and live `nest-api-smoke` have now passed on the CI runner. Keep the
original API for regression comparisons and do not silently change the default.

First see [NestJS migration guide](nest-migration.md). Its separate Docker
image must compile TypeScript, load only digest credential hashes and use a
bounded `pg.Pool` with parameterized operator lookup.

When the NestJS image has been built and the existing primary demo fixture
still exists, validate it using a separate Compose overlay:

```bash
DN=(docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml -f compose.api.yaml \
  -f compose.nest.yaml \
  --profile besu --profile db --profile sync --profile api --profile nest)

"${DN[@]}" config --quiet
"${DN[@]}" up -d --wait sms-api-nest
curl -fsS http://127.0.0.1:13001/readyz
"${DN[@]}" run --rm nest-api-smoke
```

**Expected:** NestJS health/readiness and the SAME LMT/Tele2/Bite
`ALLOW`/negative `BLOCK` acceptance outputs as the existing gateway.
If the NestJS service is unhealthy or `nest-api-smoke` fails, **M1 stays
open**; keep using the existing API while debugging the isolated service.

**Business meaning:** preserving identical policy while migrating from a
demo HTTP server to NestJS tests whether we can improve maintainability and
repeated-request database efficiency **without weakening identity checks or
SMS admission policy**. The connection pool is an engineering improvement,
not a claim of measured telecom throughput or production security.

## Final release gates and evidence

M1 is accepted **only when all** of these are true:

- [x] Four-validator Besu QBFT network and SenderRegistry roles/lifecycle
  verified against live transactions (developer WSL evidence)
- [x] 33/33 standalone SMS policy tests and 19/19 gateway/HTTP tests (WSL)
- [x] Per-operator PostgreSQL event persistence + real chain tip hash/cursor
  agreement and restart/resume tested (WSL)
- [x] Constraint-failure rollback of event/snapshot/cursor transaction (WSL)
- [x] Live, separately authenticated academic LMT/Tele2/Bite SMS ingress
  `ALLOW`/`BLOCK` and negative cases (WSL)
- [x] Actual on-chain revocation, temporarily stale Tele2 cache, fail-closed
  denial and post-restart recovery (WSL)
- [x] NestJS API compiled with a **committed frozen lockfile**, pooled DB
  adapter, and live `nest-api-smoke` passing (CI run 42698434530)
- [x] Full combined CI run confirmed successful from actual jobs and logs
  (run 42698434530, plus all jobs in 42698434535)
- [x] README and this guide reviewed against clean-runner commands and actual
  PASS/negative outputs; no committed secrets or workstation-specific prerequisites.
  An additional team-member WSL walkthrough is still welcome.
- [x] Project-owner M1 acceptance and permission to merge `milestone/m1`
  into `main` given on 2026-11-09 after reporting a complete green local test
  flow; use **Create a merge commit** (do not squash milestone history).
  The local result is self-reported, not independently logged here.

An unchecked box is not a claim of completion. Record the exact date, commands,
test output and tool version if an acceptance check changes. Do not claim
production readiness, telecom integration, real identity verification, or
instant revocation.
