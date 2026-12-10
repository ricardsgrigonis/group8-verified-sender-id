# Trusted Sender Names

University of Latvia, Blockchain for Business, Group 8. This academic prototype lets an organisation request an alphanumeric SMS Sender ID. A verifier reviews the request, a permissioned blockchain reserves the approved name, and simulated operators use local copies of the registry to check SMS routes.

**M3 is merged.** `main` includes the M0 contract, M1 operator/SMS checks, M2 application review and appeals, the M3 web interface, and the M4 single-command sandbox and Playwright tests. [M3 pull request](https://github.com/ricardsgrigonis/group8-verified-sender-id/pull/13) · [Roadmap](docs/roadmap.md)

## Quick start: the whole lab with one command

You need Git and Docker with Compose v2 (Docker Desktop on Windows or macOS). No Bash, Node.js or other tools are required.

```bash
git clone https://github.com/ricardsgrigonis/group8-verified-sender-id.git
cd group8-verified-sender-id
docker compose -f compose.sandbox.yaml up -d --wait --build
```

The first start builds the images and takes several minutes; later starts take under a minute. Then open <http://localhost/>. In GitHub Codespaces, open the forwarded port 80 from the **Ports** view. If port 80 is already taken (common on Windows), create a file named `.env` in the repository folder containing `SANDBOX_HTTP_PORT=8080`, start again, and open <http://localhost:8080/>.

The interface asks for synthetic demo keys on its **Darbojas kā / Acting as** page. Print them with:

```bash
docker compose -f compose.sandbox.yaml --profile tools run --rm tokens
```

Paste each review token into its actor's row and each SMS key into the row of the same name. The output also names the seeded demo sender, the one name that an SMS company may already send with. With the sandbox open, continue at [Prepare the browser](docs/m3-acceptance-and-business-guide.md#prepare-the-browser) and follow actions A–E in the same tab. [Action F: revocation and resynchronisation](docs/m3-acceptance-and-business-guide.md#f-revocation-and-resynchronisation) uses the older script-based lab.

| Task | Command |
| --- | --- |
| Stop, keeping all data | `docker compose -f compose.sandbox.yaml stop` |
| Start again | the same `up -d --wait --build` command |
| Reset: delete the sandbox's chain, database and generated keys | `docker compose -f compose.sandbox.yaml --profile tools down --volumes` |

Keep `--build`: without it Docker reuses images built from an older checkout. If the first start fails at `sms-seed`, reset and start again: the seed deliberately refuses to repeat a half-finished attempt. The sandbox has its own images, volumes and chain subnet, so it runs next to the older lab without touching it. [Playwright tests against a separate test sandbox](tests/e2e/README.md)

## Run M2 application review and appeals

Use Bash on Linux or WSL, Git, OpenSSL, and Docker Engine or Desktop with Compose v2 and Buildx. The initial build downloads pinned images, dependencies and the Solidity compiler. Allow enough memory for four Besu validators, PostgreSQL and NestJS.

On a **fresh Docker lab**, run:

```bash
git clone --branch main https://github.com/ricardsgrigonis/group8-verified-sender-id.git
cd group8-verified-sender-id
bash scripts/m2-lab.sh fresh
bash scripts/m2-lab.sh check
```

For an **existing, deployed and seeded M1 lab**, use its original checkout on `main` and the `existing` startup command. The default Compose project name is shared across clones. The acceptance check writes synthetic applications and registers new names permanently on that lab chain. [Existing-lab setup, expected results and API routes](docs/m2-acceptance-and-business-guide.md)

## Run the M3 web interface

The React interface, in Latvian with an English option (LV | EN switch), is part of the sandbox above. It also runs on top of the older M2 lab: applicant, verifier and operator/SMS screens. Replace `m2-lab.sh` with `m3-lab.sh` in the commands above, or add the interface to an M2 lab that is already running:

```bash
bash scripts/m3-lab.sh web
bash scripts/m3-lab.sh check
```

Open <http://127.0.0.1:13080>. [M3 acceptance and demonstration](docs/m3-acceptance-and-business-guide.md) · [Web interface guide](docs/web-interface.md)

## What the prototype checks

| Step | Decision and evidence |
| --- | --- |
| Application and mock KYB | NestJS authenticates the applicant, derives the organisation from the credential and checks a synthetic business record and representative. PostgreSQL stores the application, evidence reference and audit history. |
| Name and human review | ASCII case variants share one canonical name. An existing registration blocks approval. Protected names, one-edit look-alikes and qualifying brand prefixes require explicit rights review. A verifier records an approval or rejection with a reason. |
| Appeal | The applicant may appeal one rejection. A different reviewer records the outcome. An overturned rejection still requires verified KYB, the applicable rights review and a free name. |
| Chain registration | Approval leaves the application in `APPROVED_PENDING_CHAIN`. A reviewer then requests registration. The application becomes `ACTIVE` only after confirmation of the matching `SenderRegistered` event. The contract enforces its verifier role and permanently reserves canonical names, including after revocation. |
| SMS admission | Each M1 operator synchronizer polls Besu and updates its PostgreSQL snapshot. Each SMS admission checks snapshot freshness, active/unexpired registration, aggregator authorisation and a separate client grant. The message text is outside the policy. |

The lab uses synthetic identities and simulated telecom participants. The M3 React interface covers the applicant, verifier and operator/SMS screens. WebSocket notifications are planned for M4. [Architecture and source map](docs/architecture.md) · [M2 rules and business implications](docs/m2-acceptance-and-business-guide.md)

## Run the accepted M0 and M1 checks

The default Docker Compose file runs the **ephemeral M0 Hardhat development chain**. From the repository root:

```bash
docker compose config --quiet
docker compose up --build -d hardhat-node
docker compose run --rm contract-tests
docker compose run --rm contract-deploy
```

RPC defaults to `http://127.0.0.1:8545`. The deployment prints the registry address. Restarting the Hardhat node starts a new chain. To inspect or stop just this node, use `docker compose logs hardhat-node` or `docker compose stop hardhat-node`. [Docker setup and troubleshooting](docs/docker-setup.md)

The **persistent M1 network** runs four Besu QBFT validators, PostgreSQL and three operator synchronizers. The Node SMS adapter and the NestJS adapter expose the same policy on localhost ports 13000 and 13001. The M1 acceptance guide covers fixture seeding, authenticated ALLOW/BLOCK cases, revocation, delayed synchronization and recovery. [M1 acceptance and business interpretation](docs/m1-acceptance-and-business-guide.md)

| Component | Setup and verification |
| --- | --- |
| Besu and SenderRegistry | [Validator setup](docs/besu-qbft.md) · [Registry deployment and contract checks](docs/besu-contract-deploy.md) |
| PostgreSQL and operator workers | [Database setup](docs/postgres-setup.md) · [Persistent operator snapshots](docs/besu-postgres-sync.md) |
| SMS policy and HTTP adapters | [Standalone policy tests](docs/sms-policy.md) · [Node gateway](docs/sms-gateway.md) · [NestJS parity tests](docs/nest-migration.md) |

## Run the developer tests

Use the Node.js and pnpm versions pinned in the repository (26.13.0 and 12.18.0). From the repository root:

```bash
npm install --global pnpm@12.18.0
pnpm install --frozen-lockfile
pnpm contracts:build
pnpm test
```

The root test command runs the Hardhat contract tests, SMS admission and HTTP tests, M2 workflow rules and fixture recovery tests. Use `pnpm test:unit` to run just the Node suites. The NestJS adapter uses its own frozen lockfile. From the same repository root, run:

```bash
pnpm --dir integrations/nest-api install --frozen-lockfile
pnpm --dir integrations/nest-api build
node --test integrations/nest-api/test/*.test.mjs
```

The web interface also has its own lockfile:

```bash
pnpm --dir apps/web install --frozen-lockfile
pnpm --dir apps/web build
pnpm --dir apps/web test
```

The interface uses the NestJS application routes. The HTTP acceptance test shows them in use. The acceptance test shows the sequence of roles, requests and response assertions for both approval and appeal. [API and responses](docs/m2-acceptance-and-business-guide.md#work-with-the-api) · [HTTP acceptance test](integrations/nest-api/test/application-smoke.mjs) · [Source map](docs/architecture.md)

Solidity 0.8.38 targets Shanghai. The contract accepts 3–11 ASCII letters, digits, internal spaces or hyphens, with alphanumeric endpoints and at least one letter. Organisation and aggregator IDs are opaque `bytes32`. The contract stores neither personal evidence nor SMS content. [SenderRegistry](packages/contracts/contracts/SenderRegistry.sol) · [Contract tests](packages/contracts/test/SenderRegistry.ts) · [Runtime and dependencies](docs/runtime-and-dependencies.md)

## Local configuration

M0 runs with its defaults. For M1/M2, setup generates `.env.besu`, `.env.db`, validator and role keys, deployment metadata and synthetic credentials. Keep these with their original lab and volumes. Commit only the public example settings. [Configuration defaults](.env.example)
