# Runtime and dependency policy

The application uses **Node.js 26 LTS** and pinned pnpm and contract-tool versions. The explicit `.nvmrc` is shared by developers and CI; keep `package.json` engines in sync.

- Node.js: 26.13.0 LTS (minimum, within major 26).
- pnpm: 12.18.0.
- Hardhat: 3.21.2, Ethers + Mocha toolbox: 4.0.0.
- Solidity: 0.8.38 targeting Shanghai EVM opcodes for subsequent Besu integration.
- OpenZeppelin Contracts: 5.6.1 (npm latest stable tag as checked on 2026-11-08).
- ethers: 6.17.0; Mocha: 12.0.3; Chai: 5.3.3.
- TypeScript: 7.0.2; `@types/node`: 26.6.6.

These are **selected versions, not yet evidence of a successful installation**. TypeScript 7 is a new native compiler, and its compatibility with the project must be confirmed by a real typecheck and Hardhat test run. Do not mistake a dependency list or a green-looking workflow file for verified compatibility.

A verified `pnpm-lock.yaml` must be committed when a network-enabled environment has run `pnpm install`, `pnpm contracts:build`, `pnpm contracts:test` successfully. Then change CI to `pnpm install --frozen-lockfile` and enable package-manager caching.

No real database connection is required for M0. See `.env.example` for documented future Postgres/Besu placeholders; keep all secrets in untracked `.env` files.
