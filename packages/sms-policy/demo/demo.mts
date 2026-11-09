/**
 * Deterministic local demo using MOCKED decoded registry logs.
 * No Besu, PostgreSQL, real SMS or credentials are used here.
 */
import assert from "node:assert/strict";
import { evaluateSms, type SmsDecision } from "../src/evaluate.mts";
import { applyRegistryScan, emptyOperatorState, toOperatorSnapshot, type OperatorSyncState } from "../src/snapshot.mts";

const NOW = 1_800_000_000;
const ADDRESS = `0x${"cd".repeat(20)}`;
const KEY = `0x${"ab".repeat(32)}`;
const H1 = `0x${"11".repeat(32)}`;
const H2 = `0x${"22".repeat(32)}`;
const H3 = `0x${"33".repeat(32)}`;
const clientGrants = [{ canonicalSenderId: "csdd", organisationId: "ORG_A",
  aggregatorId: "AGG_A", clientAccountId: "CSDD_ACCOUNT", active: true }];
const attempt = { senderId: "CSDD", authenticatedAggregator: { id: "AGG_A" },
  authenticatedClient: { id: "CSDD_ACCOUNT" } };

function registeredState(operatorId: string): OperatorSyncState {
  const start = emptyOperatorState(operatorId, 13378, ADDRESS);
  const registered = applyRegistryScan(start, {
    chainId: 13378, registryAddress: ADDRESS, fromBlock: 0, toBlock: 1,
    previousBlockHash: null, toBlockHash: H1, syncedAtEpochSeconds: NOW,
    events: [{ kind: "SenderRegistered", senderIdKey: KEY,
      canonicalSenderId: "csdd", organisationId: "ORG_A",
      validUntilEpochSeconds: NOW + 3600, blockNumber: 1, logIndex: 0, blockHash: H1 }],
  });
  return applyRegistryScan(registered, {
    chainId: 13378, registryAddress: ADDRESS, fromBlock: 2, toBlock: 2,
    previousBlockHash: H1, toBlockHash: H2, syncedAtEpochSeconds: NOW,
    events: [{ kind: "AggregatorAuthorizationUpdated", senderIdKey: KEY,
      aggregatorId: "AGG_A", authorised: true,
      blockNumber: 2, logIndex: 0, blockHash: H2 }],
  });
}

function decide(
  state: OperatorSyncState,
  nowEpochSeconds: number,
  overrides: Partial<typeof attempt> = {},
): SmsDecision {
  return evaluateSms({
    operatorId: state.operatorId,
    snapshot: toOperatorSnapshot(state, clientGrants),
    attempt: { ...attempt, ...overrides },
    nowEpochSeconds,
    maxSnapshotAgeSeconds: 60,
  });
}

function show(label: string, decision: SmsDecision, expected: SmsDecision["reason"]): void {
  assert.equal(decision.reason, expected, `Unexpected outcome for ${label}`);
  console.log(`${label.padEnd(32)} ${decision.action.padEnd(5)} ${decision.reason.padEnd(28)} operator=${decision.operatorId} block=${decision.snapshotBlockNumber}`);
}

const lmt = registeredState("LMT");
const tele2 = registeredState("Tele2");

console.log("Trusted Sender Names — M1 mocked local-snapshot scenario");
console.log("These are synthetic, authenticated test principals and simulated chain logs.\n");
show("Authorised sender and client", decide(lmt, NOW), "ALLOWED");
show("Unauthorised aggregator", decide(lmt, NOW, {
  authenticatedAggregator: { id: "AGG_B" },
}), "AGGREGATOR_NOT_AUTHORISED");
show("Unauthorised client", decide(lmt, NOW, {
  authenticatedClient: { id: "OTHER_ACCOUNT" },
}), "CLIENT_NOT_AUTHORISED");

const lmtRevoked = applyRegistryScan(lmt, {
  chainId: 13378, registryAddress: ADDRESS, fromBlock: 3, toBlock: 3,
  previousBlockHash: H2, toBlockHash: H3, syncedAtEpochSeconds: NOW + 5,
  events: [{ kind: "SenderRevoked", senderIdKey: KEY,
    blockNumber: 3, logIndex: 0, blockHash: H3 }],
});
show("LMT: after revocation sync", decide(lmtRevoked, NOW + 5), "SENDER_REVOKED");
show("Tele2: before sync", decide(tele2, NOW + 5), "ALLOWED");
show("Tele2: after cache timeout", decide(tele2, NOW + 61), "SNAPSHOT_STALE");

const tele2Revoked = applyRegistryScan(tele2, {
  chainId: 13378, registryAddress: ADDRESS, fromBlock: 3, toBlock: 3,
  previousBlockHash: H2, toBlockHash: H3, syncedAtEpochSeconds: NOW + 62,
  events: [{ kind: "SenderRevoked", senderIdKey: KEY,
    blockNumber: 3, logIndex: 0, blockHash: H3 }],
});
show("Tele2: after revocation sync", decide(tele2Revoked, NOW + 62), "SENDER_REVOKED");
console.log("\nPASS: operator-specific decisions and asynchronous propagation demonstrated.");
