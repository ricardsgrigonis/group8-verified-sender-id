# Technical architecture

The accepted M0/M1 baseline provides the SenderRegistry contract, four Besu QBFT validators, PostgreSQL operator snapshots and two SMS HTTP adapters. M2 adds an off-chain application review workflow to NestJS and PostgreSQL. Hardhat provides the ephemeral contract-test network. Besu supplies the persistent registry for M1 and M2. One Compose file, `compose.sandbox.yaml`, starts all of it together with the M3 web interface.

## Follow one application through the code

| Responsibility | Source |
| --- | --- |
| Parse requests, authenticate actors and select the endpoint's role | [NestJS application controller](../integrations/nest-api/src/application.controller.ts) |
| Map bearer digests to stable synthetic principals and check business status and representation | [Application identity and mock KYB](../integrations/nest-api/src/application-identity.ts) |
| Normalize names, assess protected names and similarity, apply decisions and enforce independent appeal review | [Workflow rules](../packages/application-review/src/workflow.mts) |
| Persist the application, review, appeal and audit entry in one transaction. Coordinate registration and retries | [Application service](../integrations/nest-api/src/application.service.ts) · [Application schema](../infra/postgres/migrations/003_applications.sql) · [Registration and audit schema](../infra/postgres/migrations/004_registration_audit.sql) |
| Check reservations, sign as the lab verifier, validate the receipt and registry event | [Chain adapter](../integrations/nest-api/src/application-chain.ts) · [SenderRegistry contract](../packages/contracts/contracts/SenderRegistry.sol) |

Edit the workflow rules in `packages/application-review/src/workflow.mts`. The Nest API depends on that package (`@trusted-sender/application-review`, linked from its own `package.json`) and imports the rules by package name. Nothing is copied at build time.

## Decisions and state

An authenticated applicant submits a Sender ID. The API derives the organisation from the credential. The naming policy follows the contract's 3–11 character ASCII profile and compares lowercase canonical names. A protected name, a one-edit variant or a candidate starting with a protected name of at least four characters flags the request for rights review. A registered name remains reserved after expiry or revocation.

The reviewer checks the synthetic organisation and applicant's representation. Approval requires verified KYB, an available name and explicit rights review for a flagged name. Rejection stores the reason. The owning applicant can appeal once, and a different reviewer decides whether to uphold or overturn that rejection under the same approval rules.

Both direct approval and an overturned rejection produce `APPROVED_PENDING_CHAIN`. A unique PostgreSQL index prevents two pending approvals from claiming the same canonical name. The registration endpoint saves a signed transaction, waits for Besu outside the database transaction, and checks the receipt and matching event before recording `ACTIVE`. The contract enforces its own verifier role and uniqueness. PostgreSQL retains the decision history and confirmed hash. [Routes, transitions and retries](m2-acceptance-and-business-guide.md)

## Operator snapshots and SMS admission

Three independent workers poll Besu over HTTP JSON-RPC, validate event origin and block continuity, and commit the events, projection and scan cursor atomically in PostgreSQL. An operator may learn about a revocation later than its peers. An outdated snapshot blocks admission. Each checked SMS needs an active, unexpired registration, an authorised aggregator and an independently authenticated client with a matching grant. The M2 application status records the historical registration milestone. Current route eligibility comes from the operator's snapshot. [SMS policy](sms-policy.md) · [SMS gateway](sms-gateway.md)

`operator_sync_states.registrations_by_key` saves the exact state of the event reducer. The SQL function `apply_operator_registry_scan(jsonb)` updates `operator_registry`, `operator_authorised_aggregators`, `operator_ingested_logs` and `operator_scan_cursors` in one transaction. Each operator is serialised with `SELECT ... FOR UPDATE` and a strictly contiguous block cursor, so a failed batch never advances the committed cursor. The worker verifies the predecessor block hash and stops if its saved history diverges from the chain. It does not rewind automatically, because silently destroying audit data is dangerous. The operator IDs are logical partitions in one database, not independently controlled telecom infrastructure. [Sync worker](../apps/registry-sync/besu-db-sync.mjs) · [Sync schema](../infra/postgres/migrations/002_operator_sync.sql)

## Planned M3/M4 work

The M3 React interface in `apps/web` provides the applicant, verifier and operator screens. Its web service serves the bundle and forwards `/api/*` to NestJS on the same origin. [Web interface](web-interface.md) · [Static server and proxy](../apps/web/server.mjs) · [Latvian text](../apps/web/src/i18n/lv.ts)

The accepted WebSocket target will notify workers about registry changes. Durable scan cursors, replay of missed blocks, HTTP reconciliation, atomic PostgreSQL updates and bounded freshness remain part of that design. [Roadmap](roadmap.md)

The consortium, applicants, reviewers and SMS routes are academic simulations. Naming rights and business identity depend on off-chain evidence and human judgment.
