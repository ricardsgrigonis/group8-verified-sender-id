# Docker setup

Docker Compose is the standard way to start and verify each milestone. The M0 configuration includes only a local Hardhat development node and contract tooling; it is **not** a deployed Besu network or an SMS application yet.

## Requirements

- Docker Engine with Compose v2 plugin, or Docker Desktop with Compose v2.
- Git and internet access for the initial image / dependency / Solidity compiler downloads.
- No host Node.js, pnpm, PostgreSQL or system Solidity compiler for the Docker path.

## Commands (run from repository root)

```bash
# Validate YAML / Compose interpolation before starting:
docker compose config --quiet

# Build and start the locally exposed development JSON-RPC node:
docker compose up --build -d hardhat-node

# Verify health and inspect logs:
docker compose ps
docker compose logs --tail=80 hardhat-node

# Compile contracts, run Mocha tests and run TypeScript typechecking:
docker compose run --rm contract-tests

# Deploy SenderRegistry to the currently running node:
docker compose run --rm contract-deploy

# Stop:
docker compose down
```

The deployment prints an address. The running node binds only to `127.0.0.1:8545` on the host; within Docker, the deploy task connects to `http://hardhat-node:8545`. To change the **host** port, put `HARDHAT_RPC_PORT=18545` in an untracked `.env` file copied from `.env.example`. Do not use `0.0.0.0` in the host-side port mapping or expose this development RPC to public networks.

## Behavior and limitations

- The Hardhat chain is **ephemeral**. Restart/recreate it and its state is reset. Run the deploy command again. This is intentional for M0; Besu data volumes and PostgreSQL volumes arrive in M1.
- `contract-tests` uses an independent in-memory Hardhat chain and does not change the running `hardhat-node` service.
- `contract-deploy` writes a real transaction to the running Hardhat node and prints its address. The demo accounts used by Hardhat are **not** production or telecom identities.
- Only `hardhat-node` is started with `docker compose up`. Tool services are behind Compose profiles and run only when targeted.
- No database or sensitive identity documents are needed at M0. Future database settings belong in a complete `.env.example` and not in the image.
- If a package or compiler download fails, check DNS/Internet/proxy connectivity inside Docker. Do not bypass dependency validation by disabling peer checks.
- A `pnpm-lock.yaml` is committed. Docker always runs `pnpm install --frozen-lockfile` and fails if dependency manifests no longer match the lockfile; update it intentionally when dependencies change.

## Troubleshooting: pnpm lockfile permissions

If a Docker image build fails with `ERR_PNPM_LOCKFILE_WRITE_FILE` and `Permission denied (os error 13)` at `pnpm install`, update your checkout to include the fixed Dockerfile (commit `ae56698caea9a03b859bb9f647d0f62a95bc1a62`). The image intentionally runs pnpm as the non-root `node` user; the `/workspace` directory must also be owned by `node`. After pulling:

```bash
git pull --ff-only
docker compose build --no-cache hardhat-node
docker compose up -d hardhat-node
docker compose run --rm contract-tests
```

Do not work around this failure with world-writable permissions, `sudo pnpm` or a permanently root-run container. If installation progresses but fails on a **different** dependency or compiler error, capture that output separately.

## Troubleshooting: pnpm dependency build approval

If Docker installation fails with `ERR_PNPM_IGNORED_BUILDS` and reports `Ignored build scripts: esbuild@0.28.2`, the strict pnpm 12 dependency-script policy is working as designed. Since the project uses esbuild in its contract tooling, `pnpm-workspace.yaml` explicitly includes:

```yaml
allowBuilds:
  esbuild: true
```

This narrowly approves esbuild's install script. Do **not** disable strict dependency-build checks or enable `dangerouslyAllowAllBuilds`. Pull the latest changes and rebuild:

```bash
git pull --ff-only
docker compose build --no-cache hardhat-node
docker compose up -d hardhat-node
docker compose run --rm contract-tests
docker compose run --rm contract-deploy
```

If another dependency is reported, review the package and its required script before granting any further approval. This repair is separate from the earlier `ERR_PNPM_LOCKFILE_WRITE_FILE` filesystem permissions issue.

## CI expectations

The application repository includes a native contract-test workflow and a Docker Compose smoke job that should check configuration, build the image, run contract tests, start the node and deploy the contract. **Neither workflow should be reported as passing unless GitHub Actions confirms a successful run.** CI checks `main` and `milestone/**` pushes plus pull requests, and uses frozen pnpm installs.

## Milestone expansion

- **M1:** add four independent Besu QBFT validator services, PostgreSQL with named data volume, NestJS API, operator snapshots, simulator, health checks and relevant environment examples; replace Hardhat as the demonstration network (it can stay a testing tool).
- **M2:** integrate off-chain reviewer decisions and appeals into the API/database services.
- **M3:** add React frontend container with a browser-accessible port.
- **M4:** complete Compose end-to-end verification, crash recovery tests, clean-clone setup and documented demo script.

As services are introduced, use `depends_on` health criteria where appropriate, volume persistence for data that must survive restarts, sensible failure policies, and explicit developer-only credentials.

## M2 application review lab

Use the existing Besu, PostgreSQL and NestJS stack with the opt-in
`compose.m2.yaml` overlay. The [M2 setup and acceptance guide](m2-acceptance-and-business-guide.md)
covers fixture generation, the in-place PostgreSQL migration and the live
approval and appeals check.
