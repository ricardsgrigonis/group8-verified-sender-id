# Development roadmap

| Milestone | Deliverable | Status |
| --- | --- | --- |
| M0 | Hardhat contract and tests plus Docker Compose boot/test/deploy path | **Functional verification passed in WSL/Docker (2026-11-09): 12 tests, typecheck, healthy node and deployment. Lockfile committed and frozen installs configured; green CI run remains unconfirmed.** |
| M1 | Four-node Besu QBFT, NestJS, PostgreSQL, separate operator snapshots, route + client authentication, simulated SMS | **Verified in WSL Docker:** QBFT consensus, 33 SMS policy tests and demo, PostgreSQL base schema smoke, signed live SenderRegistry lifecycle and real ABI log replay into three in-memory snapshots. **Implemented, awaiting Docker verification:** separate LMT/Tele2/Bite Besu → PostgreSQL continuous workers, atomic event/projection/cursor migration, restart-resume and database smoke. **Still missing:** NestJS API, independent aggregator/client authentication, database-backed SMS endpoint, full end-to-end validation |
| M2 | Applications, mock KYB, protected names, similarity review, rejection and appeals | Planned |
| M3 | React application, verifier and applicant screens, live demo workflow | Planned |
| M4 | Complete multi-service Compose integration, CI hardening, failure scenarios, setup instructions and end-to-end test suite | Planned |

## Always-startable development policy

Docker Compose is the primary setup and verification path from M0 onward. Every new milestone must update `compose.yaml`, example settings, README instructions and a corresponding Docker smoke test. The M0 ephemeral Hardhat node remains available. M1 adds an optional four-node Besu Compose stack and a separate synthetic SMS policy demo; an optional PostgreSQL schema/volume is present; the API, DB persistence adapter and live event ingestion will be introduced incrementally.

## Acceptance rules

M0 functional acceptance was demonstrated in WSL/Docker on 2026-11-09: clean image build after dependency/permission fixes, Solidity compilation, all 12 Mocha tests passing, successful TypeScript check, healthy JSON-RPC node, and Hardhat Ignition deployment. The validated `pnpm-lock.yaml` is committed and frozen installs are configured, but a successful GitHub Actions run has not yet been independently confirmed.

M1 must include two separate negative SMS cases: unauthorised aggregator and unauthorised customer using an otherwise authorised aggregator. It must also show revocation sync delay and stale-cache behavior.

M2 appeals must not make rejected, duplicate or still-unverified names active by themselves.
