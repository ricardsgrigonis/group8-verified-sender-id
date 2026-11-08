# Runtime and dependency policy

The application uses **Node.js 26 LTS** and pinned pnpm and contract-tool versions. The explicit `.nvmrc` is shared by developers and CI; keep `package.json` engines in sync.

- Node.js: 26.13.0 LTS (minimum, within major 26).
- pnpm: 12.18.0.
- Hardhat: 3.21.2, Ethers + Mocha toolbox: 4.0.0.
- Solidity: 0.8.38 targeting Shanghai EVM opcodes for subsequent Besu integration.
- OpenZeppelin Contracts: 5.6.1 (npm latest stable tag as checked on 2026-11-08).
- ethers: 6.17.0; Mocha: 12.0.3; Chai: 5.3.3.
- TypeScript: 7.0.2; `@types/node`: 26.6.6.

These versions were exercised in the contributor's WSL/Docker M0 run: Solidity compiled, 12 Mocha contract tests passed, the TypeScript typecheck completed, and Ignition deployed the contract on the local Hardhat chain. This is not yet evidence of an independently verified green CI run.

The `pnpm-lock.yaml` was generated and committed by a contributor after a successful Docker rebuild and contract tests. Docker and CI now enforce `pnpm install --frozen-lockfile`; CI also enables pnpm caching. GitHub Actions run results have **not** yet been independently verified.

No real database connection is required for M0. See `.env.example` for documented future Postgres/Besu placeholders; keep all secrets in untracked `.env` files.
