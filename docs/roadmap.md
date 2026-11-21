# Development roadmap

| Milestone | Deliverable | Status |
| --- | --- | --- |
| M0 | Hardhat contract and tests plus Docker Compose boot/test/deploy path | **Functional verification passed in WSL/Docker (2026-11-09): 12 tests, typecheck, healthy node and deployment. Root lockfile committed; M0 contract and Docker jobs passed in the M1 CI workflow.** |
| M1 | Four-node Besu QBFT, NestJS, PostgreSQL, separate operator snapshots, route + client authentication, simulated SMS | **TECHNICAL ACCEPTANCE PASS in GitHub Actions, 2026-11-09.** Five [Contract tests workflow jobs](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/42698434535) and the full [M1 Besu → PostgreSQL → authenticated SMS + NestJS integration](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/42698434530) passed on a clean runner at commit `f2450e47`. The separate frozen-lockfile [NestJS preflight](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/42697990625) also passed. WSL Docker previously verified restart replay, SQL rollback and revocation/stale snapshot outcomes. The NestJS 12 API shares the validated policy, authenticates both aggregator and client, and queries operator-specific PostgreSQL snapshots through bounded `pg.Pool`. Real Besu revocation → LMT/Bite reject → stopped Tele2 stale BLOCK → Tele2 recovery passed in CI. **The project owner reported a successful WSL/Docker walkthrough and accepted M1 on 2026-11-09. The accepted baseline is on `main`.** [Test steps and business interpretation](m1-acceptance-and-business-guide.md). |
| M2 | Applications, mock KYB, protected names, similarity review, rejection and appeals | **Accepted and merged into `main` on 2026-11-19** after the owner's WSL/Docker PASS. The merge commit is `c6247dc7`. [M2 setup and business guide](m2-acceptance-and-business-guide.md) · [M2 merge](https://github.com/ricardsgrigonis/group8-verified-sender-id/pull/4) · [Integrated CI](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/44543503565) |
| M3 | React application, verifier and applicant screens, live demo workflow | **Ready for acceptance review on `milestone/m3`.** Latvian applicant, verifier and operator/SMS screens, the role-aware application list, the operator snapshot view, the same-origin proxy, Docker service, smoke test and CI workflow. [Acceptance and demonstration](m3-acceptance-and-business-guide.md) · [Web interface guide](web-interface.md) |
| M4 | Complete multi-service Compose integration, CI hardening, failure scenarios, setup instructions and end-to-end test suite | Planned |

## Accepted target architecture: WebSocket event notifications

**Planned for M3/M4 integration, not implemented in M1.** The accepted final architecture uses **WebSocket subscriptions** to notify operator synchronizers promptly about new Besu registry changes. The M1 `besu-db-sync.mjs` implementation instead uses HTTP JSON-RPC polling; this was an incremental choice to verify durable state and recovery first, not a commitment to polling as the final transport.

A WebSocket stream is not a durable event queue. Keep existing per-operator PostgreSQL cursors, block-hash/source checks, atomic event/snapshot commits, historical log backfill over JSON-RPC, reconnect handling and fail-closed snapshot freshness. Historical polling/backfill remains available for recovery and reconciliation. Future integration tests must prove authorization/revocation propagation, dropped-connection replay and equivalent SMS decisions. The group may revisit the WebSocket target **only if a demonstrably better architecture is explicitly accepted and documented**. Live UI updates may also use WebSocket, but this does not change local operator SMS admission boundaries.

## Always-startable development policy

Docker Compose is the primary setup and verification path from M0 onward. Every new milestone must update `compose.yaml`, example settings, README instructions and a corresponding Docker smoke test. The M0 ephemeral Hardhat node remains available. M1 has a live four-node Besu QBFT consortium simulation, durable operator-specific PostgreSQL projections, and a verified locally authenticated SMS Node HTTP demo. A parallel NestJS adapter with committed frozen dependencies passed its CI build and live SMS admission parity; it remains a separate overlay after milestone acceptance.

## Acceptance rules

M0 functional acceptance was demonstrated in WSL/Docker on 2026-11-09: clean image build after dependency/permission fixes, Solidity compilation, all 12 Mocha tests passing, successful TypeScript check, healthy JSON-RPC node, and Hardhat Ignition deployment. The validated `pnpm-lock.yaml` is committed and frozen installs are configured, and M0 contract/Docker tests also passed as jobs of the M1 [Contract tests workflow](https://github.com/ricardsgrigonis/group8-verified-sender-id/actions/runs/42698434535). The historical standalone `main` branch run was not rechecked.

M1 must include two separate negative SMS cases: unauthorised aggregator and unauthorised customer using an otherwise authorised aggregator. It must also show revocation sync delay and stale-cache behavior.

M2 appeals must not make rejected, duplicate or still-unverified names active by themselves.
