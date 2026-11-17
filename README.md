# Trusted Sender Names

A permissioned blockchain registry proof of concept for alphanumeric SMS Sender IDs in Latvia.

**Project:** University of Latvia — Blockchain for Business, Group 8  
**Status (2026-11-09):** M0 verified; M1 technical acceptance passed in GitHub Actions and the project owner reported a fully successful local WSL/Docker walkthrough. The owner approved the milestone merge into `main`. **Academic simulation only: no production telecom or KYB integration.**

The **on-chain registry** records approved sender names, organisational identifiers, authorised SMS aggregators, expiration timestamps, and revocations. It does **not** perform real legal-entity/KYB verification or inspect SMS content. The **off-chain SMS gateway** separately authenticates simulated aggregator and client accounts and checks operator-specific PostgreSQL snapshots.

## M1 reviewer quick links

- **[M1 acceptance tests and business interpretation](docs/m1-acceptance-and-business-guide.md)** — canonical ordered commands, exact `PASS` conditions, negative cases, failure handling, release checklist, and **why each check matters to a business**.
- [NestJS and pooled PostgreSQL migration](docs/nest-migration.md) — parallel service, separate dependency lockfile, non-destructive testing and remaining release gates.
- [Roadmap and evidence status](docs/roadmap.md) — verified M1 slices versus unverified code.

Do not equate a healthy container with full acceptance. The real operator
networks, customer onboarding, KYB and SMS providers are **simulated**;
the prototype makes no production security or delivery guarantee.

## Requirements for native development

- Node.js **26.13.0 LTS** (26.x)
- **pnpm 12.18.0** (install directly with npm; Corepack is not bundled with Node.js 26)
- Git

## Docker quick start (recommended)

M0 has a containerised local **Hardhat node**, a one-off contract test service and a one-off contract deploy service. Install **Docker Engine or Docker Desktop with Docker Compose v2**; you do not need Node.js or pnpm on the host.

```bash
git clone https://github.com/ricardsgrigonis/group8-verified-sender-id.git
cd group8-verified-sender-id

docker compose config --quiet
docker compose up --build -d hardhat-node
docker compose ps
docker compose run --rm contract-tests
docker compose run --rm contract-deploy
```

The node exposes JSON-RPC at `http://127.0.0.1:8545` and is reachable **only on the local computer**. The deployment command prints the deployed registry address. Only the node starts by default: the tests and deployment commands run when explicitly requested. To see node logs or stop the stack:

```bash
docker compose logs -f hardhat-node
docker compose down
```

**M0 verification (2026-11-09):** WSL/Docker successfully built the contracts with Solidity 0.8.38 (Shanghai), passed all 12 Mocha tests and the TypeScript check, reported a healthy Hardhat node, and deployed `SenderRegistry` using Ignition. The reported local deployment address is deliberately not a fixed configuration value. The reviewed `pnpm-lock.yaml` is committed and used with `--frozen-lockfile`; corresponding M0 contract and Docker test jobs also passed in the M1 CI workflow.

The M0 local blockchain is **ephemeral**. After `docker compose down`, deleting/recreating the node or restarting it, deploy the contract again; do not assume earlier transactions or registration data survive. The four-validator QBFT lab and persistent PostgreSQL database are available as optional M1 Compose overlays.

The first image build requires internet access to retrieve the Node image, npm packages and Solidity compiler. The committed `pnpm-lock.yaml` is used with `--frozen-lockfile` by Docker and CI; dependency changes require an explicitly reviewed lockfile update. The reported WSL Docker build and tests passed with the lockfile, while a successful CI run still needs confirmation. To change the host RPC port, copy `.env.example` to `.env` and set `HARDHAT_RPC_PORT` (for example `18545`); the service still listens on port 8545 inside Docker. Read [docs/docker-setup.md](docs/docker-setup.md) for troubleshooting and later milestones.

## M1: four-validator Besu QBFT network (development)

The optional M1 infrastructure includes four Dockerised Hyperledger Besu validators, persistent blockchain data volumes and an RPC consensus smoke test. It runs separately from the M0 Hardhat services:

```bash
bash scripts/besu-init.sh
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml --profile besu up -d --wait besu-lmt besu-tele2 besu-bite besu-verifier
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml --profile besu run --rm besu-smoke
```

The development RPC endpoint is `http://127.0.0.1:18545`. The four nodes represent hypothetical LMT, Tele2, Bite and independent verifier validators. The live Besu contract and end-to-end local SMS integration have since passed in WSL Docker. The separate NestJS + pooled PostgreSQL API now has a committed frozen lockfile and passed live admission parity in CI; formal milestone acceptance is pending. For setup, diagnostics, restart semantics and security limitations, see [docs/besu-qbft.md](docs/besu-qbft.md).

## M1: deploying the registry to live Besu (development)

After the four-node `besu-smoke` passes, the Besu contract deployment and on-chain
lifecycle smoke are available as separate Docker tasks. The zero-fee test
network uses independent, untracked admin and verifier signing keys:

```bash
# Reapply zero-fee transaction-pool flags to existing nodes; preserves volumes.
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml --profile besu up -d --wait besu-lmt besu-tele2 besu-bite besu-verifier
bash scripts/besu-roles-init.sh
# Build the Docker contracts tooling image:
docker compose build hardhat-node
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml --profile besu run --rm besu-deploy
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml --profile besu run --rm besu-contract-smoke
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml --profile besu run --rm besu-projection-smoke
```

The shared Docker image compiles the Solidity contract during **image build**, so
the one-shot Besu tasks no longer fetch compiler metadata at runtime..

The deployer verifies the chain ID and persists the live Besu contract address,
transaction hash and public role addresses in a local gitignored
`infra/besu/generated/deployment.json`. The contract smoke test sends real
transactions for registration, aggregator permission and revocation, with
negative role/duplicate tests. The separate projection smoke reads real Besu
events and reconstructs independent in-memory operator registry snapshots. These tasks have now passed real Besu Docker validation in WSL. See [docs/besu-contract-deploy.md](docs/besu-contract-deploy.md)
for secure handling, failures and restart behaviour.

## M1: live Besu → durable PostgreSQL operator snapshots (development)

The optional M1 synchronization overlay includes three independent logical
operator workers, an existing-volume-safe SQL migration, and a real RPC/DB
verification service. The workers commit registry events, denormalised registry
state and an independently tracked scan cursor **atomically** in PostgreSQL.
The real-chain event-to-PostgreSQL synchronization passed both WSL Docker and fresh CI. This section tests the sync layer; the separate NestJS and SMS admission tests appear below.

```bash
# Keep your existing Besu genesis/keys, deployment.json, .env.besu and .env.db.
# Rebuild the contract tools image first, then the worker with PostgreSQL CLI.
docker compose build hardhat-node
docker buildx build --load -f infra/docker/sync.Dockerfile -t trusted-sender-sync:dev .

docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml -f compose.postgres.yaml -f compose.sync.yaml \
  --profile besu --profile db --profile sync run --rm db-migrate-sync

docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml -f compose.postgres.yaml -f compose.sync.yaml \
  --profile besu --profile db --profile sync up -d --wait sync-lmt sync-tele2 sync-bite

docker compose --env-file .env.besu --env-file .env.db \
  -f compose.yaml -f compose.besu.yaml -f compose.postgres.yaml -f compose.sync.yaml \
  --profile besu --profile db --profile sync run --rm sync-db-smoke
```

The second migration is applied explicitly for *existing* database volumes
(the official PostgreSQL entrypoint runs new files automatically only on a
brand-new database).

See [docs/besu-postgres-sync.md](docs/besu-postgres-sync.md) for safe startup,
SQL migration, restart checks, logs and known limitations.

## M1: standalone SMS policy and operator snapshots

The M1 development branch also includes a **standalone, deterministic SMS policy** and an **event-to-operator snapshot projection**. These checks do not require a running blockchain, SMS provider, NestJS API or database:

```bash
docker compose build hardhat-node
docker compose run --rm policy-tests
docker compose run --rm policy-demo
```

The demo shows authorised and unauthorised aggregator/client cases, a revocation observed by LMT before Tele2, and fail-closed expiry of an out-of-date operator snapshot. Events, principals and grants in this demo are **synthetic**; they are not real Besu transactions or real customer authentication. See [docs/sms-policy.md](docs/sms-policy.md) for trust boundaries and what is still missing.

## M1: optional PostgreSQL development database

A PostgreSQL 18 development database can be started independently of the Hardhat and Besu services. It contains initial tables for per-operator snapshots, scan cursors and off-chain client grants:

```bash
bash scripts/db-init.sh
docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml --profile db up -d --wait postgres
docker compose --env-file .env.db -f compose.yaml -f compose.postgres.yaml --profile db run --rm db-smoke
```

The database is bound to localhost port `15432` and uses a generated local password that must not be committed. This standalone SQL smoke checks schema using synthetic data and rolls back its transaction; the real Besu ingestion and NestJS read path are verified separately in the integrated M1 tests. See [docs/postgres-setup.md](docs/postgres-setup.md).

## M1: durable Besu → PostgreSQL operator synchronizer (verified integration)

The optional `compose.sync.yaml` overlay adds **three separate local sync
workers** (LMT, Tele2 and Bite). Each reads real SenderRegistry contract events,
checks the block/contract origin, replays the deterministic operator reducer and
atomically stores event logs, registry snapshots and each operator's last
scanned block in the existing PostgreSQL database.

The new `002_operator_sync.sql` migration is **not automatically applied** to
an existing PostgreSQL volume. Run the dedicated `db-migrate-sync` container
before starting the workers. The one-off `sync-db-smoke` confirms that all
three persisted cursors and event projections agree with live Besu.

See [docs/besu-postgres-sync.md](docs/besu-postgres-sync.md) for full combined
Compose commands, local-image build, migration, recovery and testing.
**Verified in WSL Docker and fresh GitHub Actions.** The sync workers maintain separate logical operator snapshots; the independently authenticated SMS API and NestJS tests are covered by later sections.

## M1: database-backed SMS ingress simulator (development)

The optional `compose.api.yaml` adds a local-only SMS HTTP endpoint backed by
the **persisted LMT, Tele2 and Bite PostgreSQL snapshots**, together with
one-off real Besu fixture seeding and API acceptance tests. An active
synthetic Sender ID is registered on the live QBFT network; off-chain demo
client accounts/grants and separate local aggregator/client credential
allowlists are created under gitignored `infra/besu/generated/api/`.

The gateway uses the existing pure SMS policy and authenticates the simulated
aggregator and customer account through **two separate server-verified bearer
credentials** (no identity claims accepted from the SMS JSON). The smoke test
covers ALLOW for all three operator snapshots and independent BLOCK cases
for unauthorised routes, ungranted clients and missing/invalid credentials.
No per-SMS blockchain transaction is performed.

**Verified in WSL Docker and fresh GitHub Actions**, including negative principal and route tests. The original HTTP adapter uses Node.js built-in HTTP and the `psql` client; it remains available for regression comparison. A separate **NestJS 12 API with a bounded `pg.Pool`**, committed `integrations/nest-api/pnpm-lock.yaml` and verified live admission parity is available through `compose.nest.yaml`. Neither path is connected to real telecom networks.
See [docs/sms-gateway.md](docs/sms-gateway.md) for setup and security limits.

## M1: NestJS API in parallel (verified in CI)

The optional `compose.nest.yaml` overlay runs NestJS on localhost port
`13001`, while the original Node HTTP adapter stays on port `13000`.
The [NestJS setup and parity guide](docs/nest-migration.md) explains safe
startup on an existing M1 environment. Run its `nest-api-smoke` only after
the live Besu, PostgreSQL and main SMS API fixtures have been initialized;
**do not** regenerate validator keys, reset named volumes or blindly recreate
the main Sender ID fixture.

The fresh CI execution on November 9 validated the frozen Nest image,
`GET /readyz`, authenticated three-operator ALLOW cases, invalid route/client
BLOCK cases, and unchanged legacy adapter behavior. This is a **simulated SMS
admission interface**, not production gateway integration or benchmark data.
See [M1 acceptance and business interpretation](docs/m1-acceptance-and-business-guide.md)
for exact test evidence, business meaning and remaining human release sign-off.

## Native development (optional)

```bash
git clone https://github.com/ricardsgrigonis/group8-verified-sender-id.git
cd group8-verified-sender-id
npm install --global pnpm@12.18.0
pnpm install --frozen-lockfile
pnpm contracts:build
pnpm contracts:test
```

For native M0 tests, no database, Docker daemon, external RPC endpoint, or private key is required. Contract tests run against an in-memory Hardhat blockchain. The `pnpm-lock.yaml` is already committed. Use `pnpm install --frozen-lockfile` to install the reviewed dependency graph; update the lockfile intentionally only when changing dependencies.

### Deploy on a local simulated blockchain

```bash
pnpm --dir packages/contracts exec hardhat ignition deploy ignition/modules/SenderRegistry.ts
```

This is a development deployment, not the four-node Besu network. Each new ephemeral local network starts with fresh state.

Check the versions with `node --version` and `pnpm --version` before installing. The contract compiler is pinned to Solidity **0.8.38**, targeting the Shanghai EVM feature set to avoid introducing newer opcodes into the planned Besu network.

## Repository layout

- `packages/contracts/contracts/SenderRegistry.sol` — on-chain registry, role controls, and immutable reservation of names after revocation.
- `packages/contracts/test/SenderRegistry.ts` — automated happy-path and negative tests.
- `packages/contracts/ignition/modules/SenderRegistry.ts` — development deployment module.
- `docs/architecture.md` — state boundaries, SMS validation, cache synchronisation, and appeal design.
- `docs/roadmap.md` — implementation milestones.
- `.env.example` — example settings reserved for the later API, database, and Besu integration.

## On-chain rules (M0)

- Names contain **3–11 ASCII characters**; permitted characters are letters, digits, spaces, and hyphens. The first and last characters must be alphanumeric, and at least one letter is required.
- The contract converts ASCII uppercase letters to lowercase **before** deriving the canonical Sender ID key. `CSDD`, `csdd`, and `CsDd` conflict.
- An authorised `VERIFIER_ROLE` can register names, grant/revoke aggregator permissions, and revoke registrations.
- A revoked name remains reserved; re-registration or reassignment is not implicit.
- A registration must be active and unexpired, and its aggregator explicitly authorised, for `isAggregatorAuthorized` to return `true`.
- The contract stores no KYB documents, person-related evidence, client accounts, or SMS content.
- Sender-ID similarity and human review, including appeals, belong to the M2 off-chain review workflow.

`organisationId` and `aggregatorId` are opaque `bytes32` identifiers. The API must maintain the canonical off-chain mapping and validate caller identities; on-chain permissions alone do not authenticate an SMS route or client account.

## Next milestones

Docker Compose remains the primary bring-up path from M0 onward. M1 now connects the contract to a four-validator Hyperledger Besu QBFT development network, NestJS, PostgreSQL and local operator registry snapshots on the development branch. M2 adds application reviews, look-alike detection and appeals. M3 adds React screens, and M4 delivers reproducible Docker-based integration tests and the full demo. See [docs/roadmap.md](docs/roadmap.md).

## Configuration examples

M0 runs without `.env`; `HARDHAT_RPC_PORT` is optional. Future milestones will require copying `.env.example` to `.env` and replacing example database and service settings. **Never commit `.env`, credentials, private keys or production identity evidence.** Database connection samples are included early for clarity but are not yet consumed by M0 code.

## Boundaries

This is an academic proof of concept. The four-node Besu consortium, the SMS simulator, eParaksts and Enterprise Register checks are **not yet implemented** in M0. A successful registry lookup does not establish that a message is harmless or that every operator has immediately received the latest revocation.

## Application review and appeals

The M2 NestJS workflow records synthetic KYB and representation checks, verifier decisions and independent appeals in PostgreSQL. The reviewer registers an approved Sender ID through the existing Besu contract. See the [M2 setup and acceptance guide](docs/m2-acceptance-and-business-guide.md) for Compose commands, API routes and business rules.
