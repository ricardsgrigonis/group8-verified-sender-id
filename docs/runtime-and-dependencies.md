# Runtime and dependency policy

The application uses **Node.js 26 LTS** and pinned pnpm and contract-tool versions. The explicit `.nvmrc` is shared by developers and CI; keep `package.json` engines in sync.

- Node.js: 26.13.0 LTS (minimum, within major 26).
- pnpm: 12.18.0.
- Hardhat: 3.21.2, Ethers + Mocha toolbox: 4.0.0.
- Solidity: 0.8.38 targeting the Shanghai EVM used by Besu.
- OpenZeppelin Contracts: 5.6.1 (npm latest stable tag as checked on 2026-11-08).
- ethers: 6.17.0; Mocha: 12.0.3; Chai: 5.3.3.
- TypeScript: 7.0.2; `@types/node`: 26.6.6.

The M0 WSL/Docker walkthrough compiled Solidity, passed the 12 contract tests and TypeScript check, and deployed SenderRegistry with Ignition. CI also builds and tests these pins. The root pnpm workspace and the isolated NestJS project each use their committed lockfile with `--frozen-lockfile`. [M1 verification record](m1-acceptance-and-business-guide.md) · [NestJS lockfile check](../.github/workflows/m1-nest-preflight.yml)

The contract tests use an in-memory chain. The sandbox generates its keys and passwords into Docker volumes on first start and needs no environment file. The example lists the optional port and timing overrides. [Configuration defaults](../.env.example) · [M2 setup](m2-acceptance-and-business-guide.md)
