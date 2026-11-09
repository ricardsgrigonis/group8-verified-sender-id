# Technical architecture

## M0 scope

`SenderRegistry.sol` is the common registry smart contract. It stores canonical Sender ID, opaque organisation ID, validity timestamp, lifecycle status and per-Sender ID aggregator permissions. Events are emitted for registration, route changes and revocation. Off-chain identity verification, case-sensitive spelling variants and reviews are not written to this contract.

M0 can run in the Node 26 Docker image via Compose: a long-running local Hardhat JSON-RPC development node, a one-off contract test/typecheck service and a one-off deploy service. The blockchain is ephemeral and is lost on node restart/recreation. Docker is the default local bring-up route for every milestone.

M0 tests use an ephemeral Hardhat EVM. **Four-node Besu QBFT, PostgreSQL, NestJS and React are not yet installed.**

## Planned business workflow

1. An organisation submits an application and simulated KYB data to the NestJS API.
2. Backend checks conflicts and potentially deceptive names, then queues a verifier decision.
3. An authorised verifier signs a contract transaction for accepted applications.
4. A synchronisation service observes confirmed chain changes and updates each operator's snapshot.
5. SMS gateway simulation checks the operator's **local** registry snapshot, plus independently authenticated aggregator and client-account permissions.
6. Revocation emits an event; operator copies update asynchronously and may temporarily differ.

## Event transport: current M1 and accepted future target

- **Implemented M1:** Besu HTTP JSON-RPC polling (`getBlockNumber`, `getLogs`) drives three independent logical operator PostgreSQL projections. SMS decisions still use only local snapshots, not chain requests.
- **Accepted final target (planned M3/M4):** WebSocket subscriptions notify the operator workers about chain updates. Notifications trigger validated, contiguous event processing; they do not replace persisted scan cursors, replay/backfill after disconnect, atomic PostgreSQL commits or bounded snapshot freshness.
- **Reliability:** recover missed subscription events via historical RPC log scans from the last committed block. Preserve the HTTP polling/reconciliation path as fallback and test disconnected/lagging operators and revocation.
- The group may change the WebSocket target only after documenting a clearly better alternative and checking the same consistency and recovery guarantees. **No WebSocket service is shipped in the accepted M1 baseline.**

## Trust boundaries

- Smart contract uniqueness is enforced on canonical ASCII keys. It does not establish true legal ownership.
- A route authorisation is a registry permission, not proof that a network message arrived from that aggregator.
- A client-account authorisation must not be inferred merely from aggregator permission.
- SMS checks may not perform a new blockchain transaction; local snapshot freshness must be visible in decisions.
- The verifier is trusted to check KYB off-chain. Consortium validator consensus and business approval are different functions.
- Revoked names remain reserved and cannot automatically be acquired by a new owner.

## Appeals (planned M2)

Applications, reviewer decisions, denial reasons, appeal submissions, evidence references and appeal outcomes will be stored in PostgreSQL. A separate reviewer should assess an appeal. A successful appeal permits a new approval attempt; it **never bypasses the contract's duplicate protection**. The appeal itself is not an on-chain transaction.

## Naming profile

The initial MVP restricts names to 3–11 ASCII characters (letters, digits, internal spaces or hyphens, at least one letter). Case-insensitive duplicates are rejected in Solidity. More subtle look-alikes, protected-name lists and possible Unicode confusables are evaluated later by the backend and a human reviewer.

This project is an academic telecom simulation and has no direct SMS delivery infrastructure.
