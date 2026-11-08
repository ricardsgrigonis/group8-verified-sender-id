# Development roadmap

| Milestone | Deliverable | Status |
| --- | --- | --- |
| M0 | Hardhat project, SenderRegistry contract, on-chain roles, uniqueness, permissions, expiry, revocation, automated tests | Source committed; install/compile/test execution pending |
| M1 | Four-node Besu QBFT, NestJS, PostgreSQL, separate operator snapshots, route + client authentication, simulated SMS | Planned |
| M2 | Applications, mock KYB, protected names, similarity review, rejection and appeals | Planned |
| M3 | React application, verifier and applicant screens, live demo workflow | Planned |
| M4 | Docker Compose, CI hardening, error scenarios, setup instructions and end-to-end test suite | Planned |

## Acceptance rules

M0 requires a successful local dependency install, Solidity compile and the automated contract test suite. The M0 commit alone is not proof the tests passed.

M1 must include two separate negative SMS cases: unauthorised aggregator and unauthorised customer using an otherwise authorised aggregator. It must also show revocation sync delay and stale-cache behavior.

M2 appeals must not make rejected, duplicate or still-unverified names active by themselves.
