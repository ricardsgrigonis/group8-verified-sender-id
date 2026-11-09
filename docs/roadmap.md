# Development roadmap

| Milestone | Deliverable | Status |
| --- | --- | --- |
| M0 | Hardhat contract and tests plus Docker Compose boot/test/deploy path | **Functional verification passed in WSL/Docker (2026-11-09): 12 tests, typecheck, healthy node and deployment. Lockfile committed and frozen installs configured; green CI run remains unconfirmed.** |
| M1 | Four-node Besu QBFT, NestJS, PostgreSQL, separate operator snapshots, route + client authentication, simulated SMS | **Verified in WSL Docker:** four-validator QBFT, signed registry lifecycle, 33 SMS policy tests/demo, durable PostgreSQL event sync and cursor recovery (Tele2 5781 → 5782), repeated live DB smoke. **Further verified in WSL Docker:** 19/19 offline SMS API/HTTP tests and rebuilt contract/synchronizer images. **Also verified in WSL:** PostgreSQL CHECK-constraint fault injection rolled back audit/registry/cursor atomically (LMT block 10917 unchanged). **Live WSL acceptance PASS:** ACTIVE synthetic Sender ID deployed to Besu, independently verified aggregator/client tokens and grant rules, three local PostgreSQL snapshots at block 11182 all ALLOW, unauthorised route/client/unverified principal BLOCK, forged client identity HTTP 400. **Real revocation and recovery PASS in WSL:** all operators ALLOW before revocation (block 13861); Besu revocation at block 13872 → LMT/Bite BLOCK SENDER_REVOKED; stopped Tele2 briefly ALLOW on block 13866 then BLOCK SNAPSHOT_STALE; restarted Tele2 BLOCK SENDER_REVOKED by block 13903. Scoped verifier-only Docker fixture mounts worked during the test. **NestJS candidate staged (NOT yet verified):** NestJS 12 controller/module, pooled parameterized PostgreSQL API, isolated dependency manifest, parallel Docker service and CI preflight. **Still missing:** generated + committed reviewed Nest lockfile, frozen Nest Docker build, passing live Nest ALLOW/BLOCK parity smoke, verified full combined GitHub Actions and guide review. Canonical step-by-step test and business rationale: [M1 acceptance](m1-acceptance-and-business-guide.md). |
| M2 | Applications, mock KYB, protected names, similarity review, rejection and appeals | Planned |
| M3 | React application, verifier and applicant screens, live demo workflow | Planned |
| M4 | Complete multi-service Compose integration, CI hardening, failure scenarios, setup instructions and end-to-end test suite | Planned |

## Always-startable development policy

Docker Compose is the primary setup and verification path from M0 onward. Every new milestone must update `compose.yaml`, example settings, README instructions and a corresponding Docker smoke test. The M0 ephemeral Hardhat node remains available. M1 has a live four-node Besu QBFT consortium simulation, durable operator-specific PostgreSQL projections, and a verified locally authenticated SMS Node HTTP demo. A parallel NestJS adapter awaits frozen dependency and Docker acceptance.

## Acceptance rules

M0 functional acceptance was demonstrated in WSL/Docker on 2026-11-09: clean image build after dependency/permission fixes, Solidity compilation, all 12 Mocha tests passing, successful TypeScript check, healthy JSON-RPC node, and Hardhat Ignition deployment. The validated `pnpm-lock.yaml` is committed and frozen installs are configured, but a successful GitHub Actions run has not yet been independently confirmed.

M1 must include two separate negative SMS cases: unauthorised aggregator and unauthorised customer using an otherwise authorised aggregator. It must also show revocation sync delay and stale-cache behavior.

M2 appeals must not make rejected, duplicate or still-unverified names active by themselves.
