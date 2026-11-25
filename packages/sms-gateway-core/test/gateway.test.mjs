import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  decideSms, identifyPrincipal, validateCredentialConfig, bearerToken,
} from "../src/gateway.mjs";

const now = 1_800_000_000;
const aggregatorA = "0x" + "1".repeat(64);
const aggregatorB = "0x" + "2".repeat(64);
const organisationId = "0x" + "3".repeat(64);
const clientGood = "550e8400-e29b-41d4-a716-446655440000";
const clientOther = "550e8400-e29b-41d4-a716-446655440001";
const tokens = {
  aggregatorA: "A".repeat(43), aggregatorB: "B".repeat(43),
  clientGood: "C".repeat(43), clientOther: "D".repeat(43),
};
const hash = (value) => createHash("sha256").update(value).digest("hex");
const credentials = validateCredentialConfig({
  aggregators: [
    { id: aggregatorA, sha256: hash(tokens.aggregatorA) },
    { id: aggregatorB, sha256: hash(tokens.aggregatorB) },
  ],
  clients: [
    { id: clientGood, sha256: hash(tokens.clientGood) },
    { id: clientOther, sha256: hash(tokens.clientOther) },
  ],
});
const snapshot = {
  operatorId: "LMT",
  blockNumber: 123,
  syncedAtEpochSeconds: now - 10,
  registrations: [{
    canonicalSenderId: "swedbank",
    organisationId,
    status: "ACTIVE",
    validUntilEpochSeconds: now + 3600,
    authorisedAggregatorIds: [aggregatorA],
  }],
  clientGrants: [{
    canonicalSenderId: "swedbank",
    organisationId,
    aggregatorId: aggregatorA,
    clientAccountId: clientGood,
    active: true,
  }],
};
function headers(a = tokens.aggregatorA, c = tokens.clientGood) {
  return {
    authorization: a ? `Bearer ${a}` : undefined,
    "x-client-authorization": c ? `Bearer ${c}` : undefined,
  };
}
const evaluate = (h, body = { senderId: "Swedbank" }, local = snapshot) =>
  decideSms({ operatorId: "LMT", body, headers: h,
    credentials, loadSnapshot: async () => local,
    nowEpochSeconds: now, maxSnapshotAgeSeconds: 60 });

test("independent verified identities permit a granted Sender ID only", async () => {
  const result = await evaluate(headers());
  assert.equal(result.httpStatus, 200);
  assert.deepEqual(result.body,
    { action: "ALLOW", reason: "ALLOWED", operatorId: "LMT", snapshotBlockNumber: 123 });
});

for (const { description, local, reason } of [
  {
    description: "a sender expires while the snapshot is being read",
    local: { ...snapshot, registrations: [{ ...snapshot.registrations[0], validUntilEpochSeconds: now + 2 }] },
    reason: "SENDER_EXPIRED",
  },
  {
    description: "a snapshot crosses the freshness limit during the read",
    local: { ...snapshot, syncedAtEpochSeconds: now - 59 },
    reason: "SNAPSHOT_STALE",
  },
  {
    description: "a worker refreshes the snapshot during the read",
    local: { ...snapshot, syncedAtEpochSeconds: now + 1 },
    reason: "ALLOWED",
  },
]) {
  test(description, async (t) => {
    let clock = now;
    t.mock.method(Date, "now", () => clock * 1000);
    const decision = await decideSms({
      operatorId: "LMT", body: { senderId: "Swedbank" }, headers: headers(), credentials,
      loadSnapshot: async () => {
        clock += 2;
        return local;
      },
    });
    assert.equal(decision.body.reason, reason);
  });
}

test("verified but unapproved aggregator route is blocked", async () => {
  const result = await evaluate(headers(tokens.aggregatorB));
  assert.equal(result.body.reason, "AGGREGATOR_NOT_AUTHORISED");
});

test("verified but ungranted customer account is blocked independently", async () => {
  const result = await evaluate(headers(tokens.aggregatorA, tokens.clientOther));
  assert.equal(result.body.reason, "CLIENT_NOT_AUTHORISED");
});

test("unknown aggregator and missing client credentials fail closed", async () => {
  assert.equal((await evaluate(headers("X".repeat(43)))).body.reason,
    "AGGREGATOR_UNAUTHENTICATED");
  assert.equal((await evaluate(headers(tokens.aggregatorA, null))).body.reason,
    "CLIENT_UNAUTHENTICATED");
});

test("claiming a client or aggregator ID in SMS body is rejected", async () => {
  const result = await evaluate(headers(), { senderId: "Swedbank", clientAccountId: clientOther });
  assert.equal(result.httpStatus, 400);
  assert.equal(result.body.error, "INVALID_SMS_REQUEST");
});

test("stale and missing operator snapshots fail closed", async () => {
  assert.equal((await evaluate(headers(), undefined, {
    ...snapshot, syncedAtEpochSeconds: now - 61,
  })).body.reason, "SNAPSHOT_STALE");
  assert.equal((await evaluate(headers(), undefined, null)).body.reason,
    "SNAPSHOT_UNAVAILABLE");
});

test("on-chain revocation already synced to this operator blocks delivery", async () => {
  const revoked = {
    ...snapshot,
    registrations: [{ ...snapshot.registrations[0], status: "REVOKED" }],
  };
  const decision = await evaluate(headers(), { senderId: "Swedbank" }, revoked);
  assert.equal(decision.body.action, "BLOCK");
  assert.equal(decision.body.reason, "SENDER_REVOKED");
});

test("expired Sender ID cannot be used even with both valid principals", async () => {
  const expired = {
    ...snapshot,
    registrations: [{ ...snapshot.registrations[0], validUntilEpochSeconds: now - 1 }],
  };
  assert.equal((await evaluate(headers(), undefined, expired)).body.reason, "SENDER_EXPIRED");
});

test("an unrelated Sender ID is not silently inherited from an allowed route", async () => {
  assert.equal((await evaluate(headers(), { senderId: "Swedbnk" })).body.reason,
    "SENDER_NOT_REGISTERED");
});

test("an inactive customer grant or a mismatched organisation fails closed", async () => {
  const inactive = {
    ...snapshot,
    clientGrants: [{ ...snapshot.clientGrants[0], active: false }],
  };
  assert.equal((await evaluate(headers(), undefined, inactive)).body.reason,
    "CLIENT_NOT_AUTHORISED");
  const otherOrg = {
    ...snapshot,
    clientGrants: [{ ...snapshot.clientGrants[0], organisationId: "0x" + "4".repeat(64) }],
  };
  assert.equal((await evaluate(headers(), undefined, otherOrg)).body.reason,
    "CLIENT_NOT_AUTHORISED");
});

test("an operator's cache can ALLOW before sync, then BLOCK after revocation", async () => {
  const before = await evaluate(headers(), undefined, snapshot);
  const after = await evaluate(headers(), undefined, {
    ...snapshot,
    blockNumber: snapshot.blockNumber + 6,
    registrations: [{ ...snapshot.registrations[0], status: "REVOKED" }],
  });
  assert.equal(before.body.action, "ALLOW");
  assert.equal(after.body.action, "BLOCK");
  assert.equal(after.body.reason, "SENDER_REVOKED");
  assert.equal(after.body.snapshotBlockNumber, snapshot.blockNumber + 6);
});

test("malformed identity configuration and bearer strings are rejected", () => {
  assert.equal(bearerToken("Basic AAA"), null);
  assert.equal(bearerToken("Bearer too-short"), null);
  assert.equal(identifyPrincipal("Bearer " + "X".repeat(43), credentials.clients), null);
  assert.throws(() => validateCredentialConfig({
    aggregators: [
      { id: aggregatorA, sha256: "x" }, { id: aggregatorB, sha256: "y" },
    ], clients: [],
  }));
});

test("a token cannot authenticate both aggregator and customer", () => {
  assert.throws(() => validateCredentialConfig({
    aggregators: [
      { id: aggregatorA, sha256: hash(tokens.aggregatorA) },
      { id: aggregatorB, sha256: hash(tokens.aggregatorB) },
    ],
    clients: [
      { id: clientGood, sha256: hash(tokens.aggregatorA) },
      { id: clientOther, sha256: hash(tokens.clientOther) },
    ],
  }), /never authenticate both/);
});

test("unrecognised operator does not trigger a database read", async () => {
  const result = await decideSms({
    operatorId: "Malicious", body: { senderId: "Swedbank" },
    headers: headers(), credentials,
    loadSnapshot: () => { throw new Error("database should not be queried"); },
    nowEpochSeconds: now,
  });
  assert.equal(result.httpStatus, 404);
});
