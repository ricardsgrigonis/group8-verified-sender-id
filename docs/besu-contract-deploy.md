# Deploy and verify SenderRegistry on the real M1 Besu QBFT network

The M1 `SenderRegistry` contract is first compiled/tested on M0 Hardhat. This optional
step sends **real signed transactions** to the running four-validator Besu QBFT
lab (chain ID **13378**). This is not a public blockchain deployment.

This guide assumes the four-node `besu-smoke` has already passed and the
PostgreSQL schema has been verified separately. The initial Besu network has
zero account balances and `zeroBaseFee: true`. Following [Besu's free-gas
network guidance](https://docs.besu-eth.org/private-networks/how-to/configure/free-gas/),
all four Besu nodes are configured with both `--min-gas-price=0` and
`--tx-pool-enable-balance-check=false`. This is **development-only**, not a
public or production gas policy.

## Update the existing validators without losing chain state

Stay on `milestone/m1` and pull the latest changes:

```bash
git switch milestone/m1
git pull --ff-only
```

Do **not** regenerate `infra/besu/generated` or delete the four Besu volumes.
Your previously working `.env.besu` and validator keys are reused. Apply the
modified command-line flags by recreating the validator containers in place:

```bash
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml \
  --profile besu up -d --wait besu-lmt besu-tele2 besu-bite besu-verifier

docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml \
  --profile besu run --rm besu-smoke
```

Existing named volumes and the genesis file are retained. If Compose reports
an error, inspect logs before making any changes to network identities.

## Generate independent local signing identities

```bash
bash scripts/besu-roles-init.sh
```

This creates **two different local, untracked private keys** at:

- `infra/besu/generated/roles/admin.key`
- `infra/besu/generated/roles/verifier.key`

Both are mode 600. The deployer account receives `DEFAULT_ADMIN_ROLE`;
a separate account receives `VERIFIER_ROLE`. Validator private keys are
**not** reused as business-approval keys. These keys must remain local and
must never be used with public blockchain funds. The init script refuses to
overwrite an existing partial pair; do not delete or regenerate keys after
deployment.

## Build the contract tools image

The deployment and smoke tasks reuse the same `trusted-sender-contracts:dev`
image as the existing contract tests. **Rebuild it after pulling new source.**
The image now executes `pnpm contracts:build` **once at image build time** and
stores Hardhat's compilation artifacts/cache in the resulting image. The
ephemeral Besu deployment/test containers use these artifacts directly: they
**do not** download the Solidity compiler or its version list at runtime.

On a normal network with trusted public HTTPS certificates:

```bash
docker compose build hardhat-node
```

**On a corporate network with HTTPS inspection**, such as a trusted Fortinet
CA installed outside the repository, use the optional BuildKit secret in the
*committed Dockerfile* (no temporary Dockerfile editing required):

```bash
docker buildx build --load \
  --secret id=work_ca,src="$HOME/certs/Fortinet_CA_SSL.cer" \
  -f infra/docker/contracts.Dockerfile \
  -t trusted-sender-contracts:dev .
```

The optional secret is read only during the two Dockerfile `RUN` instructions
that perform global pnpm installation, frozen dependency installation, and
Solidity compilation. It is **not** copied into the final image. The image
build must succeed through the `pnpm contracts:build` step **before** running
`besu-deploy`; otherwise the compiled contract artifact may be missing.
Never disable TLS validation or commit a company CA, credential or private key.
Use only CA certificates approved by the corresponding network administrator.

A diagnostic like `Error HHE905: Couldn't download compiler version list`
inside `besu-deploy` indicates an outdated contract tools image or old
runtime compilation commands. Update `milestone/m1`, rebuild the image as
above and confirm that the current `compose.besu.yaml` runs the Besu tasks
directly with `node`. **Do not reset the Besu validators to fix this.**

## Deploy and confirm the live contract

```bash
docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml \
  --profile besu run --rm besu-deploy

docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml \
  --profile besu run --rm besu-contract-smoke

docker compose --env-file .env.besu -f compose.yaml -f compose.besu.yaml \
  --profile besu run --rm besu-projection-smoke
```

The Docker image compiles the source using the existing Hardhat
configuration (Solidity 0.8.38, Shanghai) during image creation. The deployment
task then reads the prebuilt artifact and signs a **zero-gas-price**
transaction with the local admin key. It checks the receipt, deployed bytecode,
and on-chain role assignments and writes:

```text
infra/besu/generated/deployment.json
```

This local, untracked file contains only the chain ID, deployment address,
transaction hash, block number and public admin/verifier addresses. Re-running
`besu-deploy` verifies and reuses the recorded live contract; it does **not**
redeploy or overwrite the record. Never treat the contract address from an
earlier M0 Hardhat chain as the Besu address.

The **read-only event projection smoke** fetches actual `SenderRegistered`,
`AggregatorAuthorizationUpdated`, and `SenderRevoked` logs through
`eth_getLogs`, verifies their contract address and block hashes, decodes them
with the deployed contract ABI, and replays the results through the already
unit-tested per-operator reducer. It constructs **separate in-memory** LMT,
Tele2, and Bite snapshots. This proves the ABI/log-to-snapshot connection, but
it does not yet persist projections to PostgreSQL or authenticate customer
accounts. Run it **after** `besu-contract-smoke`, since it expects at least
one complete synthetic lifecycle on-chain.

The live-contract smoke test creates a **fresh synthetic Sender ID** on the
persistent Besu chain and checks that:

1. An admin lacking `VERIFIER_ROLE` cannot register an ID.
2. The verifier registers it using a signed transaction and emits
   `SenderRegistered`.
3. The case-folded duplicate is rejected by the live contract.
4. The verifier authorises an aggregator and `isAggregatorAuthorized`
   is true only for that aggregator.
5. Revocation emits `SenderRevoked`, stops effective authorisation and
   permanently reserves the name.

Expected successful output includes:

```text
PASS: SenderRegistry deployed at 0x...
PASS: live Besu SenderRegistry transactions and role checks (chain 13378).
PASS: decoded ... real Besu registry events into independent operator snapshots.
```

The smoke test leaves **synthetic historical events** in the permanent
development blockchain. Re-running it uses a new random test Sender ID.

## Recover safely

- If the deployment reports a stale `deployment.json` or a chain mismatch,
  **do not erase keys, the deployment file or validator volumes**. Inspect the
  running chain ID and recorded contract first.
- If a deployment transaction was mined but the container stopped before
  recording its receipt, inspect the transaction hash and logs before retrying.
  Automated recovery from a crash in this exact window is not implemented yet.
- If a zero-fee transaction stays pending, check that all **four** validators
  were recreated with `--tx-pool-enable-balance-check=false` and that
  `besu-smoke` still passes.
- If a container reports a missing command or an absent contract artifact,
  rebuild the shared `trusted-sender-contracts:dev` image. Docker image
  caching is independent of `git pull`.

The end-to-end API, PostgreSQL projection worker and authenticated SMS ingress
are **subsequent M1 work**. This milestone slice establishes real on-chain
transactions and audit events only; it does not perform real telecom or KYB
checks.
