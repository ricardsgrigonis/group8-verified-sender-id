# Docker setup

Docker Compose on `main` runs the accepted M0 contract lab, M1 Besu/SMS lab and M2 application review lab. [M2 fresh and existing lab setup](m2-acceptance-and-business-guide.md) · [M1 acceptance](m1-acceptance-and-business-guide.md)

## Requirements

- Docker Engine or Docker Desktop with Compose v2 and Buildx. M1/M2 setup uses Bash and OpenSSL.
- Git and internet access for the initial image / dependency / Solidity compiler downloads.
- No host Node.js, pnpm, PostgreSQL or system Solidity compiler for the Docker path.

## M0 Hardhat commands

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

# Stop the ephemeral Hardhat node:
docker compose stop hardhat-node
```

The deployment prints an address. The running node binds only to `127.0.0.1:8545` on the host; within Docker, the deploy task connects to `http://hardhat-node:8545`. To change the **host** port, put `HARDHAT_RPC_PORT=18546` in an untracked `.env` file copied from `.env.example`. Do not use `0.0.0.0` in the host-side port mapping or expose this development RPC to public networks.

## Behavior and limitations

- The Hardhat chain is **ephemeral**. Restart/recreate it and its state is reset. Run the deploy command again. M1 and M2 use named volumes for Besu and PostgreSQL.
- `contract-tests` uses an independent in-memory Hardhat chain and does not change the running `hardhat-node` service.
- `contract-deploy` writes a real transaction to the running Hardhat node and prints its address. The demo accounts used by Hardhat are **not** production or telecom identities.
- Only `hardhat-node` is started with `docker compose up`. Tool services are behind Compose profiles and run only when targeted.
- M1/M2 generate database credentials in `.env.db`. The image build excludes the generated lab files.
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

## Acceptance workflows

The contract workflow runs the contract tests and deploys to Hardhat. The integrated workflow exercises real Besu, PostgreSQL, operator synchronization, SMS admission and NestJS. On `main` and milestone branches CI also runs the documented fresh-lab setup, repeats acceptance on the seeded M1 stack, and tests independent appeal review under PostgreSQL contention. [Contract checks](../.github/workflows/contracts.yml) · [Integrated checks](../.github/workflows/m1-sync.yml) · [M2 checks](../.github/workflows/m2-review.yml)

The M3 workflow builds and tests the web interface, then starts a fresh lab with `scripts/m3-lab.sh` and runs the M2 acceptance and web smoke tests. [M3 checks](../.github/workflows/m3-web.yml) · [Web interface guide](web-interface.md)
