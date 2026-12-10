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
provided to this repository. The accepted M1 implementation is available on `main`.

This document records **what M1 was accepted on and what it means for the
business**. It is intended for a technical reviewer, lecturer, or another team
member who did **not** write the implementation.

The acceptance runs above used the M1 lab: several Compose files combined on
the command line, host setup scripts and one smoke script per check. The
single-command sandbox (`compose.sandbox.yaml`) has replaced that lab, and its
Compose files, scripts and smoke tests are no longer in the repository. The
exact commands of the original walkthrough are in this file's Git history;
commit `e88cb25` contains them and the files they use.
The sections below keep each accepted check with its expected result and
business meaning, and say how the same behaviour is checked today.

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

## How the checks run today

Start the sandbox as in the [quick start](../README.md#quick-start-the-whole-lab-with-one-command).
The Playwright tests start their own separate test sandbox; see the
[Playwright guide](../tests/e2e/README.md).

| Accepted M1 check | How it runs today |
| --- | --- |
| A. Unit and policy tests | `pnpm test:unit`, in CI on every pull request |
| B. Database durability | The sandbox's sync workers are healthy only while their copy is fresh; `tests/e2e/api/snapshot.spec.ts` and `propagation.spec.ts` check each operator's copy. **Two parts have no successor: the deliberate SQL rollback, and the comparison of each stored cursor with the chain's block hash.** |
| C. Live SMS ingress | `tests/e2e/api/sms-matrix.spec.ts`, in CI |
| D. Revocation and a disconnected operator | The sandbox's `revocation` tool, in CI after the Playwright tests and by hand |
| E. NestJS parity | `tests/e2e/api/sms-matrix.spec.ts` sends every case through both adapters and requires the same decision |

Do not post the keys printed by the sandbox's `tokens` tool, or HTTP
Authorization headers, in screenshots or issue reports.

## Accepted checks

### A. Unit and policy tests: no blockchain or database changes

```bash
pnpm install --frozen-lockfile
pnpm test:unit
```

**Accepted result:** 19/19 SMS gateway/HTTP tests and 33/33 standalone policy
tests passed, with 0 failed. `pnpm test:unit` runs the same suites together
with the ones added since. These assert independent identities, blocked unknown
aggregators/customers, expiry/revocation, stale snapshots, forged HTTP fields,
malformed requests, and a database outage that must fail closed.

**Business meaning:** two separate verified identities are necessary. Even
when a sender name exists and an aggregator is approved, an ungranted customer
account cannot borrow that name; unauthorised route and customer use are
rejected. The application also protects itself from accepting a request's
self-declared customer ID as proof.

### B. Database durability: real Besu events

**Accepted result:**
- `PASS: real Besu events and verified cursors persisted atomically for 3
  operator snapshots.`
- `PASS: PostgreSQL rejected invalid registry update; audit rows, projection
  and cursor rolled back atomically ...`

The rollback test intentionally injected an invalid sender status **after** an
audit insert and checked that the failed statement left the event log,
registry state and cursor unchanged.

**Today:** each sandbox sync worker reports healthy only while its scan cursor
is less than 45 seconds old. The Playwright tests register names during the
run and wait until all three operators' copies show them. Two parts of the
accepted check were removed with the M1 lab and have not been rebuilt for the
sandbox: the rollback test, and the comparison of each operator's stored
cursor hash and registry rows with the chain's block hash and the saved
reducer state. The workers still write through the database function that
both exercised, `apply_operator_registry_scan`.

**Business meaning:** no operator should silently move its synchronization
checkpoint past a partially applied revocation/authorization event. Recovery
can replay uncommitted work rather than mistakenly treating incomplete data
as authoritative. This is **not** a full power-loss or storage-durability test.

### C. Live SMS ingress: real chain registration → each operator → HTTP

**Accepted result:** a final line `PASS: real local DB-backed SMS ALLOW/BLOCK
and independent aggregator/client credentials.`, with these cases:

| Action being tested | Expected | Business meaning |
| --- | --- | --- |
| Approved aggregator + separately granted client, LMT | `ALLOW` | Sender name is usable after verified onboarding and permissions |
| Same valid pair, Tele2 and Bite | `ALLOW` | Three operators independently consume common registry facts |
| Valid client, **wrong aggregator** | `BLOCK AGGREGATOR_NOT_AUTHORISED` | Provider cannot route without explicit sender permission |
| Valid aggregator, **client without grant** | `BLOCK CLIENT_NOT_AUTHORISED` | Aggregator cannot lend a brand to another customer |
| Unknown/missing bearer credentials | `BLOCK ...UNAUTHENTICATED` | An SMS request cannot authenticate itself |
| Caller includes a fake client ID in JSON | HTTP `400 INVALID_SMS_REQUEST` | Transport refuses identity spoofing |

**Today:** `tests/e2e/api/sms-matrix.spec.ts` checks the allowed case, both
authorisation blocks and an unregistered name at all three operators, and the
forged body field at LMT, each through both adapters. The unauthenticated
cases run only in the offline tests of section A: no test sends a missing or
unknown key to a running sandbox.

```bash
pnpm e2e:install
pnpm e2e -- --project=api
```

The API reads **only the requested operator's own PostgreSQL snapshot**,
not the live chain for each SMS. The three snapshots can be at different
block heights; the `ALLOW` policy must still check freshness.

**Business meaning:** sender identity trust is separated from route
authorization and the real customer sending the SMS. This helps deter sender
name impersonation, but it **does not prove that an SMS message's content is
safe or non-fraudulent**.

### D. Real revocation and temporarily disconnected operator

This three-stage test creates a **separate** synthetic sender and
intentionally revokes it on-chain. It does not revoke the seeded demo sender.
Run it on a running sandbox, one command at a time:

```bash
docker compose -f compose.sandbox.yaml --profile tools run --rm revocation prepare

# Do not pause between stop and revoke: the test requires a fresh Tele2 cache.
docker compose -f compose.sandbox.yaml stop sync-tele2
docker compose -f compose.sandbox.yaml --profile tools run --rm revocation revoke

# ALWAYS restore the stopped worker, even if revoke reported an error.
docker compose -f compose.sandbox.yaml start sync-tele2
docker compose -f compose.sandbox.yaml --profile tools run --rm revocation recover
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
already be committed. The tool records its progress in the sandbox's SMS
fixture volume and refuses to prepare a new scenario while one is unfinished.

The test sender is valid for two hours. If `revoke` did not run within that
time it can no longer succeed. Give the scenario up, make sure `sync-tele2` is
running, and prepare a new one:

```bash
docker compose -f compose.sandbox.yaml --profile tools run --rm revocation abandon
```

**Business meaning:** revocations propagate **asynchronously**. An operator
may temporarily accept a sender whose revocation it has not learned about
yet; this is a deliberate freshness-window tradeoff, not instantaneous global
blocking. Once a cached snapshot is too old, the SMS admission policy
**fails closed** rather than trusting indefinitely stale authorisations.
This limits but does not eliminate the propagation-delay risk.

### E. NestJS + pooled PostgreSQL acceptance (RELEASE GATE — PASSED IN CI)

At acceptance the NestJS adapter ran **in parallel** to the verified Node.js
HTTP adapter, with its own reviewed `integrations/nest-api/pnpm-lock.yaml`
and a frozen Docker build, and had to produce the same LMT/Tele2/Bite
`ALLOW`/negative `BLOCK` outputs as the existing gateway.

**Today:** the sandbox runs both adapters, NestJS under `/api` and the Node
gateway under `/gateway`. `tests/e2e/api/sms-matrix.spec.ts` sends every case
to both at each operator and fails if their decisions differ.

**Business meaning:** preserving identical policy while migrating from a
demo HTTP server to NestJS tests whether we can improve maintainability and
repeated-request database efficiency **without weakening identity checks or
SMS admission policy**. The connection pool is an engineering improvement,
not a claim of measured telecom throughput or production security.

## Release gates as accepted on 2026-11-09

M1 was accepted **only when all** of these were true:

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

Do not claim production readiness, telecom integration, real identity
verification, or instant revocation.
