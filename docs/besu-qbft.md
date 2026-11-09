# Four-validator Besu QBFT development network (M1 infrastructure)

This adds a **separate, optional** Hyperledger Besu 26.11.0 network to the existing Hardhat M0 application. It consists of four QBFT validator nodes labelled LMT, Tele2, Bite and verifier. These are *simulated members of an academic local consortium*, not independently controlled telecom systems.

**Scope:** QBFT genesis, local validator identities, Docker containers, persistent node volumes and an RPC consensus smoke check. The separate **live contract deployment and ABI-event replay** are implemented as additional one-off M1 tasks; see [docs/besu-contract-deploy.md](besu-contract-deploy.md). The NestJS API, persistent PostgreSQL synchronization and live SMS ingress are not part of this infrastructure bootstrap.

## Prerequisites

- Docker Engine/Compose v2 and Bash (WSL Ubuntu is supported).
- Internet access to pull `hyperledger/besu:26.11.0` and `node:26.13.0-bookworm-slim`.
- For development, allow Docker approximately 4–6 GB RAM for the network.
- No host Node.js, Java, pnpm, Solidity compiler or Besu installation is needed.

## Initial setup, once per local network

Run in the **application repo root** while on `milestone/m1`:

```bash
git pull --ff-only
bash scripts/besu-init.sh
```

The setup script invokes Besu's `operator generate-blockchain-config` to create a QBFT genesis with four initial validators, then assigns those identities to LMT, Tele2, Bite and verifier. It creates:

- `infra/besu/generated/genesis.json`
- `infra/besu/generated/validators/{lmt,tele2,bite,verifier}/key` and `key.pub`
- `.env.besu` containing the (public) bootnode enode and host RPC port

These generated files are **gitignored**. The node private keys are not encrypted; use them only in a disposable, isolated development lab. The script will *not* silently regenerate an existing genesis or overwrite an existing validator identity. Don't delete generated identities while old data volumes still contain chain data.

## Start the four-validator consortium

The second Compose file extends the existing project Compose file without changing how M0 runs:

```bash
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml config --quiet

docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml \
  --profile besu up -d --wait \
  besu-lmt besu-tele2 besu-bite besu-verifier
```

The nodes share the same generated genesis and create QBFT blocks by consensus. Validator data uses four independent Docker named volumes. P2P communication stays on the isolated `besu-lab` bridge network. For initial, deterministic peer discovery, the network uses the private subnet `172.29.188.0/24` with fixed addresses `.11`–`.14`; change it in the Compose file and init script together **before** creating a network if this subnet conflicts with your machine.

The single exposed RPC endpoint is **localhost only**:

```text
http://127.0.0.1:18545
```

You can adjust the published host-side port in the generated `.env.besu` with `BESU_RPC_PORT=... `. Internal Docker RPC is always `besu-lmt:8545`. The previous Hardhat endpoint at `127.0.0.1:8545` stays unchanged.

## Verify consensus (not just container startup)

```bash
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml \
  --profile besu run --rm besu-smoke
```

The smoke checker uses JSON-RPC from inside the private Compose network and checks:

- all four nodes have chain ID 13378;
- all four report the same four QBFT validator addresses;
- each node has P2P peers;
- all four agree on a common block hash at the same block height;
- block height increases across consecutive observations.

Expected output starts with `PASS: four Besu QBFT validators share a growing chain.` A healthy container or a successful `docker compose config` alone does **not** prove consensus. If smoke fails, please capture full output and logs.

Manual JSON-RPC check, if `curl` is available:

```bash
curl --silent --show-error -X POST http://127.0.0.1:18545 \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","method":"qbft_getValidatorsByBlockNumber","params":["latest"],"id":1}'
```

## Logs, stop and persistence

```bash
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml ps
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml logs --tail=150 besu-lmt besu-tele2 besu-bite besu-verifier

# Stop just Besu validators; preserve volumes and the M0 Hardhat service:
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml \
  stop besu-lmt besu-tele2 besu-bite besu-verifier
```

Re-running the same `up -d --wait` command restarts the four validators using the **same persisted** state. Avoid `docker compose down -v`: it removes named validator volumes, and when using both Compose files it can also stop the M0 Hardhat service.

If initialization fails halfway through, first inspect the output. Delete a partial `infra/besu/generated/` and `.env.besu` **only if no running or persisted validator chain depends on them**, then rerun initialization.

## Limitations and security

- The four validator containers are named after hypothetical consortium participants. They **do not represent independent infrastructure or independent governance**.
- There is no signed transaction sender or prefunded deployer account in this infrastructure-only step. Contract deployment and transaction-finality tests on Besu are the next milestone slice.
- The current Docker nodes expose unauthenticated RPC only through the WSL host loopback and the trusted local Docker network; this is not a production security model. Never expose port 18545 publicly.
- The Besu image and on-chain genesis parameters are pinned. Validator keys are intentionally *different per local installation*, so the genesis hash can differ across machines.
- The Solidity contracts are still compiled against the Shanghai EVM in M0; this QBFT genesis activates Shanghai at its genesis timestamp. Deployment compatibility must be validated with an actual Besu transaction.
- This repo's M0 Docker setup continues to work unchanged using `docker compose ...` with no Besu overlay.

References: [Besu QBFT tutorial](https://docs.besu-eth.org/private-networks/tutorials/qbft/), [QBFT configuration](https://docs.besu-eth.org/private-networks/how-to/configure/consensus/qbft/), [Besu node keys](https://docs.besu-eth.org/public-networks/concepts/node-keys).
