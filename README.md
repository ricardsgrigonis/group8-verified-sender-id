# Trusted Sender Names

A permissioned blockchain registry proof of concept for alphanumeric SMS Sender IDs in Latvia.

**Project:** University of Latvia — Blockchain for Business, Group 8  
**Status:** Milestone M0 — smart contract and automated contract tests

The registry records approved sender names, organisational identifiers, authorised SMS aggregators, expiration timestamps, and revocations. It does **not** verify company identity, inspect SMS content, or authenticate an aggregator's customers.

## Requirements

- Node.js **26.13.0 LTS** (26.x)
- **pnpm 12.18.0** (install directly with npm; Corepack is not bundled with Node.js 26)
- Git

## Quick start (M0)

```bash
git clone https://github.com/ricardsgrigonis/group8-verified-sender-id.git
cd group8-verified-sender-id
npm install --global pnpm@12.18.0
pnpm install
pnpm contracts:build
pnpm contracts:test
```

No database, Docker daemon, external RPC endpoint, or private key is required for M0. Contract tests run against an in-memory Hardhat blockchain. Installation generates `pnpm-lock.yaml`; commit the generated lockfile once dependencies have been installed, compiled and tested successfully. Until then, CI uses `--no-frozen-lockfile` and dependency resolution is not yet reproducible.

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
- Sender-ID similarity and human review, including appeals, belong to the off-chain application planned for M2.

`organisationId` and `aggregatorId` are opaque `bytes32` identifiers. The API must maintain the canonical off-chain mapping and validate caller identities; on-chain permissions alone do not authenticate an SMS route or client account.

## Next milestones

M1 connects the contract to a four-validator Hyperledger Besu QBFT development network, NestJS, PostgreSQL and local operator registry snapshots. M2 adds application reviews, look-alike detection and appeals. M3 adds React screens, and M4 delivers reproducible Docker-based integration tests and the full demo. See [docs/roadmap.md](docs/roadmap.md).

## Configuration examples

M0 needs no `.env`. For later milestones, copy `.env.example` to `.env` and change all sample values. **Never commit `.env`, credentials, private keys or production identity evidence.** Database connection samples are included early for clarity but are not yet consumed by M0 code.

## Boundaries

This is an academic proof of concept. The four-node Besu consortium, the SMS simulator, eParaksts and Enterprise Register checks are **not yet implemented** in M0. A successful registry lookup does not establish that a message is harmless or that every operator has immediately received the latest revocation.
