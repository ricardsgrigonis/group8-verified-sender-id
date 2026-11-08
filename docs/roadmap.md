# Development roadmap

| Milestone | Deliverable | Status |
| --- | --- | --- |
| M0 | Hardhat contract and tests plus Docker Compose boot/test/deploy path | **Functional verification passed in WSL/Docker (2026-11-09): 12 tests, typecheck, healthy node and deployment. Lockfile committed and frozen installs configured; green CI run remains unconfirmed.** |
| M1 | Four-node Besu QBFT, NestJS, PostgreSQL, separate operator snapshots, route + client authentication, simulated SMS | Planned |
| M2 | Applications, mock KYB, protected names, similarity review, rejection and appeals | Planned |
| M3 | React application, verifier and applicant screens, live demo workflow | Planned |
| M4 | Complete multi-service Compose integration, CI hardening, failure scenarios, setup instructions and end-to-end test suite | Planned |

## Branching policy

Keep `main` stable. Do larger M1 work in `milestone/m1`, using short-lived feature branches/PRs into that milestone. Merge `milestone/m1` into `main` only after the relevant Docker smoke tests and acceptance scenarios pass. Apply the same strategy to later milestones. See `docs/contributing.md`.

## Always-startable development policy

Docker Compose is the primary setup and verification path from M0 onward. Every new milestone must update `compose.yaml`, example settings, README instructions and a corresponding Docker smoke test. Currently only the ephemeral Hardhat node and one-off contract tasks exist; the complete consortium / API / web stack will be introduced incrementally.

## Acceptance rules

M0 functional acceptance was demonstrated in WSL/Docker on 2026-11-09: clean image build after dependency/permission fixes, Solidity compilation, all 12 Mocha tests passing, successful TypeScript check, healthy JSON-RPC node, and Hardhat Ignition deployment. A validated `pnpm-lock.yaml` and independently confirmed GitHub Actions run are still required for reproducibility/CI hardening.

M1 must include two separate negative SMS cases: unauthorised aggregator and unauthorised customer using an otherwise authorised aggregator. It must also show revocation sync delay and stale-cache behavior.

M2 appeals must not make rejected, duplicate or still-unverified names active by themselves.
