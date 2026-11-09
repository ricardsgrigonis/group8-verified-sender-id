# SMS admission and per-operator registry snapshots (M1)

M1 contains a standalone **pure TypeScript policy** and a **replayable registry-log projection**. The modules are deliberately independent from Besu, the HTTP API and the eventual PostgreSQL store, so their security semantics can be tested before integration.

## Implemented source

- `packages/sms-policy/src/evaluate.mts` — deterministic SMS ALLOW/BLOCK decision against one operator's local snapshot.
- `packages/sms-policy/src/snapshot.mts` — apply ordered registration, aggregator authorisation and revocation events from an explicitly configured chain and contract to an operator-specific registry projection.
- `packages/sms-policy/test/*.test.mts` — positive and negative regression tests, including revocation propagation lag, stale-cache failure, duplicate events, interrupted scans and local operator isolation.
- `packages/sms-policy/demo/demo.mts` — reproducible synthetic walkthrough of successful delivery, unauthorised aggregator/client, revocation seen by LMT before Tele2, stale cache, and later Tele2 synchronisation.

These are **development simulations**, not live SMS handling, a running Besu synchronizer, or production authentication.

## Try the synthetic demonstration

On Node.js 26/pnpm 12 installed natively:

```bash
pnpm policy:typecheck
pnpm policy:test
pnpm policy:demo
```

Or use Docker Compose (does not require starting any other service):

```bash
docker compose build hardhat-node
docker compose run --rm policy-tests
docker compose run --rm policy-demo
```

The M1 policy services reuse the `trusted-sender-contracts:dev` image from M0. After `git pull`, rebuild it before running new policy commands; otherwise a stale image can fail with `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL` and `Command "policy:typecheck" not found`. The rebuild copies the updated root `package.json` and policy source into the image.

The tests use Node's native test runner and TypeScript stripping. They do not require a new package dependency or a database.

## Trust boundaries

The policy only accepts *trusted context*, prepared by a **server-side authentication adapter**:

1. The decoded event stream must come from the expected chain ID and deployed `SenderRegistry` contract. A future Besu sync adapter must verify block headers, contract addresses, ABI/event signatures, ordered logs and scanned block ranges.
2. The snapshot must belong to the operator processing the message, contain a valid scan position, and be sufficiently fresh. When unavailable or older than the configured threshold, the academic simulator **blocks**.
3. The aggregator identity must be derived from the authenticated message-ingress connection, **not** from an SMS body or caller-supplied JSON.
4. The authenticated **client account** needs an independent active grant for the exact sender, organisation and aggregator. A different client of an authorised aggregator is not implicitly authorised.
5. Client-account grants and evidence remain **off-chain**; the blockchain only records approved Sender IDs and authorised aggregator IDs. The absence of a local client grant causes BLOCK, even for an authorised on-chain aggregator.

The policy does not assess SMS content, detect scam URLs, or guarantee protection if an authorised account or endpoint is compromised. The policy must not generate a blockchain transaction for an individual SMS.

## Snapshot consistency and replay

`emptyOperatorState(operatorId, chainId, registryAddress)` creates an empty cursor before genesis. After a successful scan, `applyRegistryScan(state, batch)` accepts only a contiguous **scanned block range** starting at the previous cursor + 1. The batch has a chain ID, contract address, previous tip hash, current tip hash and ABI-decoded registry events. The reducer:

- validates chain and contract matches;
- checks cursor continuity, event ordering, block positions and tip hashes;
- applies registrations, grant/revoke aggregator events and sender revocations;
- refuses impossible state transitions or conflicting data;
- produces a fresh state object without mutating the previous state when an event is invalid;
- updates the last-scanned block and sync timestamp even if that block range contains **no relevant events** (heartbeat).

After the completed projection is **atomically persisted with its cursor**, `toOperatorSnapshot(state, clientGrants)` combines it with separately authenticated off-chain client grants for the SMS decision.

The pure reducer is **not** a Besu client and cannot prove that supplied decoded events or block hashes are genuine; that is the responsibility of the future RPC adapter. Persisting cursor and projection separately would risk skipping events after a crash; store them in one database transaction. A data corruption or chain mismatch must trigger controlled reconciliation from a trusted block, never silent cursor advancement.

## Asynchronous revocation

QBFT finality applies to the chain itself. Operators synchronise *independently*, so their local snapshots can temporarily disagree. A recently revoked sender might still pass at an operator with an otherwise fresh, lagging snapshot, until the revocation event arrives or the cache becomes stale. This is an explicit prototype trade-off, **not instant cross-operator revocation**.

The default teaching demonstration uses a 60-second freshness threshold. It does not assert this is a telecom-grade service-level objective; refine it with operational requirements before deployment.

## Planned M1 integration

- **Implemented but awaiting WSL Docker verification:** deploy the contract to the four-validator Besu network and replay authentic ABI-decoded registry events into independent *in-memory* operator snapshots (see [docs/besu-contract-deploy.md](besu-contract-deploy.md)).
- **Verified in WSL Docker:** initial PostgreSQL schema for operator projections, scan cursors, aggregator identities and off-chain client grants; still needs versioned migrations and the real persistence adapter.
- Build a NestJS authentication layer and event-ingestion service that decodes actual registry logs from Besu.
- Store each operator's snapshot and cursor atomically and replay/reconcile after restart.
- Expose authenticated simulated SMS endpoints; never allow a caller to spoof the server-established aggregator or client principal.
- Add end-to-end Docker tests exercising sender registration, approved route, blocked client, revocation propagation and stale-cache outages across the services.
