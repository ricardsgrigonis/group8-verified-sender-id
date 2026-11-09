import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalizeSenderId,
  evaluateSms,
  type EvaluationContext,
  type SenderRegistration,
  type SmsDecision,
} from "../src/evaluate.mts";

const NOW = 1_800_000_000;
const registration: SenderRegistration = {
  canonicalSenderId: "csdd",
  organisationId: "ORG_A",
  status: "ACTIVE",
  validUntilEpochSeconds: NOW + 1800,
  authorisedAggregatorIds: ["AGGREGATOR_A"],
};
const valid: EvaluationContext = {
  operatorId: "LMT",
  nowEpochSeconds: NOW,
  maxSnapshotAgeSeconds: 60,
  snapshot: {
    operatorId: "LMT",
    blockNumber: 140,
    syncedAtEpochSeconds: NOW - 10,
    registrations: [registration],
    clientGrants: [{
      canonicalSenderId: "csdd",
      organisationId: "ORG_A",
      aggregatorId: "AGGREGATOR_A",
      clientAccountId: "CLIENT_1",
      active: true,
    }],
  },
  attempt: {
    senderId: "CSDD",
    authenticatedAggregator: { id: "AGGREGATOR_A" },
    authenticatedClient: { id: "CLIENT_1" },
  },
};

const clone = (): EvaluationContext => structuredClone(valid);
function expectBlocked(context: EvaluationContext, reason: SmsDecision["reason"]): void {
  const decision = evaluateSms(context);
  assert.equal(decision.action, "BLOCK");
  assert.equal(decision.reason, reason);
}

test("allows a fully authenticated registered sender route and client", () => {
  assert.deepEqual(evaluateSms(valid), {
    action: "ALLOW", reason: "ALLOWED", operatorId: "LMT", snapshotBlockNumber: 140,
  });
});

test("canonicalization mirrors contract ASCII, case, length and boundary rules", () => {
  assert.equal(canonicalizeSenderId("CSDD"), "csdd");
  assert.equal(canonicalizeSenderId("A 2"), "a 2");
  assert.equal(canonicalizeSenderId("A-B"), "a-b");
  for (const id of ["AB", "ABCDEFGHIJKL", "1234", "-CSDD", "CSDD-", "A_B", " A2", "CŠDD", "A\u0000B"]) {
    assert.equal(canonicalizeSenderId(id), null, id);
  }
});

test("rejects invalid Sender ID rather than normalising it silently", () => {
  const c = clone();
  c.attempt.senderId = " CSDD";
  expectBlocked(c, "INVALID_SENDER_ID");
});

test("fails closed when operator has no local snapshot", () => {
  const c = clone();
  c.snapshot = null;
  expectBlocked(c, "SNAPSHOT_UNAVAILABLE");
});

test("does not use one operator's snapshot for another operator", () => {
  const c = clone();
  c.operatorId = "BITE";
  expectBlocked(c, "SNAPSHOT_UNAVAILABLE");
});

test("blocks stale local snapshots independently of chain availability", () => {
  const c = clone();
  c.snapshot!.syncedAtEpochSeconds = NOW - 61;
  expectBlocked(c, "SNAPSHOT_STALE");
});

test("allows exactly the configured freshness boundary", () => {
  const c = clone();
  c.snapshot!.syncedAtEpochSeconds = NOW - 60;
  assert.equal(evaluateSms(c).action, "ALLOW");
});

test("fails closed for future-dated snapshot and invalid freshness policy", () => {
  const future = clone();
  future.snapshot!.syncedAtEpochSeconds = NOW + 1;
  expectBlocked(future, "SNAPSHOT_STALE");
  const badThreshold = clone();
  badThreshold.maxSnapshotAgeSeconds = -1;
  expectBlocked(badThreshold, "SNAPSHOT_STALE");
});

test("blocks absent sender and ambiguous duplicate snapshot records", () => {
  const missing = clone();
  missing.snapshot!.registrations = [];
  expectBlocked(missing, "SENDER_NOT_REGISTERED");
  const duplicated = clone();
  duplicated.snapshot!.registrations = [registration, registration];
  expectBlocked(duplicated, "REGISTRY_INCONSISTENT");
});

test("blocks an already revoked sender even when the aggregator used to be authorised", () => {
  const c = clone();
  c.snapshot!.registrations = [{ ...registration, status: "REVOKED" }];
  expectBlocked(c, "SENDER_REVOKED");
});

test("blocks expired sender at the exact expiry timestamp", () => {
  const c = clone();
  c.snapshot!.registrations = [{ ...registration, validUntilEpochSeconds: NOW }];
  expectBlocked(c, "SENDER_EXPIRED");
});

test("rejects a route when no authenticated aggregator identity is provided", () => {
  const c = clone();
  c.attempt.authenticatedAggregator = null;
  expectBlocked(c, "AGGREGATOR_UNAUTHENTICATED");
});

test("independently rejects an authenticated but unauthorised aggregator", () => {
  const c = clone();
  c.attempt.authenticatedAggregator = { id: "AGGREGATOR_B" };
  expectBlocked(c, "AGGREGATOR_NOT_AUTHORISED");
});

test("rejects a client missing independent authentication", () => {
  const c = clone();
  c.attempt.authenticatedClient = null;
  expectBlocked(c, "CLIENT_UNAUTHENTICATED");
});

test("rejects another authenticated client using the same authorised aggregator", () => {
  const c = clone();
  c.attempt.authenticatedClient = { id: "CLIENT_OTHER" };
  expectBlocked(c, "CLIENT_NOT_AUTHORISED");
});

test("inactive client grants do not provide sender rights", () => {
  const c = clone();
  c.snapshot!.clientGrants = [{ ...c.snapshot!.clientGrants[0]!, active: false }];
  expectBlocked(c, "CLIENT_NOT_AUTHORISED");
});

test("grants must match sender, organisation and authenticated route", () => {
  for (const patch of [
    { canonicalSenderId: "other" },
    { organisationId: "ORG_B" },
    { aggregatorId: "AGGREGATOR_B" },
  ]) {
    const c = clone();
    c.snapshot!.clientGrants = [{ ...c.snapshot!.clientGrants[0]!, ...patch }];
    expectBlocked(c, "CLIENT_NOT_AUTHORISED");
  }
});

test("revocation takes effect only after a new operator snapshot is applied", () => {
  const beforeSync = clone();
  assert.equal(evaluateSms(beforeSync).action, "ALLOW");
  const afterSync = clone();
  afterSync.snapshot!.blockNumber = 141;
  afterSync.snapshot!.registrations = [{ ...registration, status: "REVOKED" }];
  expectBlocked(afterSync, "SENDER_REVOKED");
});

test("outage beyond max snapshot age blocks even without revocation events", () => {
  const c = clone();
  c.nowEpochSeconds = NOW + 61;
  expectBlocked(c, "SNAPSHOT_STALE");
});
