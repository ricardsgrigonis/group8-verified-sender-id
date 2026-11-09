# Optional M1 PostgreSQL development database

M1 includes a separate PostgreSQL 18.6 Docker Compose overlay with a persistent database volume, initial SQL schema, and a transactional smoke test. This prepares the data model for local operator registry snapshots, chain-log cursors and **off-chain** aggregator/client account grants.

This is an academic development database. **Live Besu event ingestion and durable LMT/Tele2/Bite operator projections have been implemented and verified** in the optional M1 sync overlay, including a restart/resume and live PostgreSQL smoke. A local-only SMS HTTP bridge with separately verified simulated aggregator/client credentials has also been committed, but its live Docker test is pending. The required NestJS transport remains to be implemented. LMT/Tele2/Bite represent separate *logical* operator snapshots inside one database, **not three independently operated PostgreSQL servers**.

## One-time setup (WSL / Bash)

From the application repository root:

```bash
git switch milestone/m1
git pull --ff-only
bash scripts/db-init.sh
```

The script creates **`.env.db`** with a randomly generated 48-character hexadecimal PostgreSQL password. The file is ignored by Git and excluded from Docker build contexts. Do not paste or commit its password.

## Start and verify

```bash
docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml config --quiet

docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml \
  --profile db up -d --wait postgres

docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml \
  --profile db run --rm db-smoke
```

Expected final SQL result:

```text
PASS: PostgreSQL M1 schema and off-chain client grant relationships
```

The smoke test inserts synthetic operator, registry, aggregator, client grant and log records, validates their relationships, and executes **ROLLBACK**. It does not modify production data or use any actual customer evidence.

The host TCP port is **127.0.0.1:15432**, using the random credentials in `.env.db`. Within the Compose network future API containers will connect to `postgres:5432`. Port 15432 can be changed using `POSTGRES_HOST_PORT` in `.env.db`.

## Schema overview

`infra/postgres/migrations/001_init.sql` creates:

- `operator_directory` — three simulated mobile operators.
- `operator_scan_cursors` — independently persisted chain ID, contract address, scanned tip hash, block number and freshness timestamp for each operator.
- `operator_registry` — each operator's copy of Sender ID, organisation, status and expiry.
- `operator_authorised_aggregators` — the active route permissions represented in each operator's local snapshot.
- `operator_ingested_logs` — per-operator chain events for audit and replay.
- `aggregator_directory`, `client_accounts`, `client_sender_grants` — off-chain client identity associations and explicit Sender ID grants, without storing raw authentication credentials or KYB documents.

The authoritative registry remains the smart contract, and the authoritative account verification remains the API/identity system. **The database does not inherently authenticate client accounts, verify legal ownership or prove that an SMS is safe.**

The `compose.sync.yaml` workers already persist the registry projection, applied logs and each operator's scan cursor in **one PostgreSQL transaction**. The `002_operator_sync.sql` migration must be applied explicitly to an existing volume; see [docs/besu-postgres-sync.md](besu-postgres-sync.md). A scanned block is never marked committed before its effects are written.

## Migration and persistence caveats

PostgreSQL 18+ uses `/var/lib/postgresql/18/docker` as its internal PGDATA. The Docker volume is intentionally mounted at **`/var/lib/postgresql`**, in accordance with the official Docker image guidance.

The official image executes `/docker-entrypoint-initdb.d/001_init.sql` **only once**, when the named volume is new. It does not apply new migrations automatically when an existing database starts. A versioned migration runner is a later M1 task. If schema changes, do not delete volumes to apply migrations without first ensuring you can afford to lose the development data.

To inspect logs or stop just the database:

```bash
docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml \
  logs --tail=100 postgres

docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml \
  stop postgres
```

Do not run `docker compose down -v` on a network that contains data you need: it removes the named PostgreSQL volume. The random password in `.env.db` must remain consistent with the initial database volume; changing it in the file alone does not change an existing PostgreSQL role password.

The Besu network uses the separate `compose.besu.yaml` overlay and its own `.env.besu`. Neither stack starts automatically as part of normal M0 tests.

Official reference: [Docker PostgreSQL image: PGDATA and persistent volumes](https://hub.docker.com/_/postgres).
