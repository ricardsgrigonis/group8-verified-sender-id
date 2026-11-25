# Durable Besu → PostgreSQL operator sync (M1)

This slice takes **real signed registry events** from the local four-validator
Besu QBFT lab and persists three **independent logical operator projections**
in the existing PostgreSQL 18.6 development database. It does **not** introduce
independent telecom-controlled databases, real sender ownership verification,
authentication, a NestJS API, or production SMS delivery.

Verified in clean GitHub Actions and the developer's WSL/Docker lab:
Besu QBFT consensus, live SenderRegistry transaction/event decoding,
PostgreSQL migrations, standalone SMS policy, persisted operator projections,
restart-safe scan cursor recovery, and atomic rollback. The full M1 scenario
also checks independently authenticated SMS decisions through the legacy HTTP
adapter and the separate NestJS service. See the [M1 acceptance guide](m1-acceptance-and-business-guide.md)
for the exact evidence and scope of these simulated tests.

## Preserve the network and database you already have

Use the original lab checkout on `main` for the accepted M1 and M2 setup.

Keep **all** existing local state:

- `infra/besu/generated/genesis.json` and validator keys
- `infra/besu/generated/deployment.json` (the real deployed registry address)
- `.env.besu` and `.env.db`
- Four Besu validator volumes and the PostgreSQL volume

**Never** run `docker compose down -v`, erase or regenerate these identities,
or run `--remove-orphans` across separate overlay stacks just to silence a
warning. The Compose commands below include all relevant overlay files at once.

## Build the two worker images

The contract-tools image deploys the registry and runs the contract checks:

```bash
docker compose build hardhat-node
```

The worker image is independent of it and can be built before or after:

```bash
docker buildx build --load \
  -f infra/docker/sync.Dockerfile \
  -t trusted-sender-sync:dev .
```

The synchronizer lives in `apps/registry-sync` with its own `package.json`
and frozen `pnpm-lock.yaml`; `ethers` is its only npm dependency. The image
starts from the pinned Node image, adds Debian's `psql` client and copies in
the shared SMS snapshot reducer and the contract interface from
`packages/registry-abi`. It does not read the compiled Solidity artifact. It
uses `psql` to transmit hex-encoded JSON payloads to a SQL function, avoiding
SQL interpolation of untrusted event values. The package manager does not run
at worker startup.

## Apply migration 002 to the EXISTING PostgreSQL volume

Compose `/docker-entrypoint-initdb.d` SQL files are run only on **first**
database creation. Do not expect a newly added migration to execute against a
previously initialised persistent volume.

```bash
# All commands in this guide use the same project and combined Compose overlays:
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml config --quiet

docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml \
  --profile besu --profile db --profile sync run --rm db-migrate-sync
```

Successful migration output should include `CREATE TABLE`, `CREATE FUNCTION`
and `COMMIT`, with no `ERROR` lines. The migration is idempotent:
`CREATE TABLE IF NOT EXISTS` and `CREATE OR REPLACE FUNCTION` retain existing
data and can be re-applied intentionally.

**Data model:** `operator_sync_states.registrations_by_key` saves the exact
reducer state; existing `operator_registry`, `operator_authorised_aggregators`,
`operator_ingested_logs` and `operator_scan_cursors` are updated in one
transaction by `apply_operator_registry_scan(jsonb)`. Each operator is
serialised with `SELECT ... FOR UPDATE` and a strictly contiguous block cursor.
A failed batch never advances the committed cursor.

## Start three independent operator workers

```bash
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml \
  --profile besu --profile db --profile sync up -d --wait sync-lmt sync-tele2 sync-bite
```

Each worker polls the Besu RPC over the Docker network, checks the configured
chain ID, deployed contract bytecode, each returned log's origin and block hash,
and uses the pure event reducer to detect impossible transitions, skipped blocks
or a changed saved chain tip. It then saves a batch of up to 500 blocks.

No transaction occurs on-chain for each SMS or each sync poll. New blocks with
no registry events still update the last-scanned block and freshness timestamp
on the *next* successful batch.

To inspect progress without exposing passwords:

```bash
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml \
  --profile besu --profile db --profile sync \
  logs --tail=80 sync-lmt sync-tele2 sync-bite
```

## Verify the durable projections

Run the live database/RPC smoke after the three workers are running:

```bash
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml \
  --profile besu --profile db --profile sync run --rm sync-db-smoke
```

The checker waits for each operator to commit historical registration, route
permission and revocation events, then validates the saved chain ID/contract,
event counts, stored registry records and that each persisted scanned-tip hash
matches Besu. Expected output ends with:

```text
PASS: real Besu events and verified cursors persisted atomically for 3 operator snapshots.
```

For a **restart/resume demonstration**, stop one worker only:

```bash
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml \
  --profile besu --profile db --profile sync \
  stop sync-tele2
```

Other operators continue syncing. After several additional blocks, restart
Tele2:

```bash
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml \
  --profile besu --profile db --profile sync up -d --wait sync-tele2
```

The Tele2 worker should resume at the saved cursor + 1, not rescan from zero
or skip a block. Re-run `sync-db-smoke` and check the Tele2 logs. The Node and NestJS SMS endpoints read these committed snapshots. [SMS admission and parity checks](m1-acceptance-and-business-guide.md)

## Non-destructive SQL rollback fault injection

The restart/replay smoke proves cursor continuity but does **not** by itself
prove that an interrupted SQL update cannot leave a partially committed
event. The separate `db-rollback-smoke` test now verifies transaction
atomicity at the database layer without deleting or rewriting real chain
history:

```bash
docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml \
  -f compose.postgres.yaml -f compose.sync.yaml \
  --profile besu --profile db --profile sync \
  run --rm db-rollback-smoke
```

The test locks **only LMT's scan cursor** momentarily, constructs a deliberately
invalid synthetic next-block update, then invokes the real
`apply_operator_registry_scan` PostgreSQL function. The function first
inserts a synthetic audit log, but a `CHECK` constraint must reject the
invalid Sender ID status later in that same statement. The test catches
that expected rejection and confirms **all three remain unchanged**: the
operator cursor, registration projection and audit event rows.

Expected success:

```text
PASS: PostgreSQL rejected invalid registry update; audit rows, projection and cursor rolled back atomically ...
```

The fake log and record **must not remain** in the database. Only a
successfully committed real Besu scan may advance the actual cursor. This is
a transaction-level constraint-failure test, not a simulated sudden
power loss or recovery after lost PostgreSQL storage.

## Security and limits

- Persistent PostgreSQL data uses the existing **local** `.env.db` password.
  Its value is never committed or copied into GitHub Actions artifacts.
- The operator IDs are *logical partitions in one database*. They are not
  independently controlled telecom infrastructure.
- `SYNC_ONCE=1` catches up to a **fixed initial chain head** and exits. This is
  useful in CI; the normal services run continuously.
- The sync process verifies the predecessor block hash and fails closed if
  saved history diverges. An operator/reorg reconciliation or rewind mechanism
  is intentionally not automatic because silently destroying audit data is
  dangerous; recovery must be designed and tested separately.
- Stale/unavailable operator snapshots must ultimately lead to the existing
  policy's `BLOCK/SNAPSHOT_STALE` and `BLOCK/SNAPSHOT_UNAVAILABLE`
  decisions. This worker does not itself authenticate SMS clients or deliver
  messages.
- Only the internal worker should have permission to advance cursors; the
  single development database user and lack of independently enforced
  database roles are not production-grade security.
