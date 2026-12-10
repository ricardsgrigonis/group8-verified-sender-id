import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { validateCredentialConfig } from "../../packages/sms-gateway-core/src/gateway.mjs";
import { createSmsHttpHandler } from "./http.mjs";

const now = 1_800_000_000;
const org = "0x" + "3".repeat(64);
const aggA = "0x" + "1".repeat(64);
const aggB = "0x" + "2".repeat(64);
const clientA = "550e8400-e29b-41d4-a716-446655440000";
const clientB = "550e8400-e29b-41d4-a716-446655440001";
const tokens = {
  aggA: "A".repeat(43), aggB: "B".repeat(43),
  clientA: "C".repeat(43), clientB: "D".repeat(43),
};
const hash = (value) => createHash("sha256").update(value).digest("hex");
const credentials = validateCredentialConfig({
  aggregators: [
    { id: aggA, sha256: hash(tokens.aggA) },
    { id: aggB, sha256: hash(tokens.aggB) },
  ],
  clients: [
    { id: clientA, sha256: hash(tokens.clientA) },
    { id: clientB, sha256: hash(tokens.clientB) },
  ],
});
const snapshot = {
  operatorId: "LMT", blockNumber: 789,
  syncedAtEpochSeconds: now - 2,
  registrations: [{
    canonicalSenderId: "swedbank", organisationId: org,
    status: "ACTIVE", validUntilEpochSeconds: now + 3600,
    authorisedAggregatorIds: [aggA],
  }],
  clientGrants: [{
    canonicalSenderId: "swedbank", organisationId: org,
    aggregatorId: aggA, clientAccountId: clientA, active: true,
  }],
};

async function withServer(snapshotLoader, callback, clock = () => now) {
  const server = createServer(createSmsHttpHandler({
    credentials, loadSnapshot: snapshotLoader,
    maxSnapshotAgeSeconds: 60,
    nowEpochSeconds: clock,
    logError: () => {}, // expected synthetic database failures are asserted below
  }));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    return await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const auth = () => ({
  authorization: `Bearer ${tokens.aggA}`,
  "x-client-authorization": `Bearer ${tokens.clientA}`,
});
const path = "/v1/operators/LMT/sms-check";

test("HTTP ingress returns local-snapshot ALLOW with no chain access", async () => {
  let reads = 0;
  await withServer(async () => { reads++; return snapshot; }, async (base) => {
    const health = await fetch(base + "/healthz");
    assert.equal(health.status, 200);
    assert.equal((await health.json()).status, "ok");
    const response = await fetch(base + path, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ senderId: "Swedbank" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      action: "ALLOW", reason: "ALLOWED",
      operatorId: "LMT", snapshotBlockNumber: 789,
    });
    assert.equal(reads, 1, "Only one operator-local DB load per SMS");
  });
});

test("HTTP blocks an unapproved aggregator and independently ungranted client", async () => {
  await withServer(async () => snapshot, async (base) => {
    for (const [header, reason] of [
      [{ ...auth(), authorization: `Bearer ${tokens.aggB}` }, "AGGREGATOR_NOT_AUTHORISED"],
      [{ ...auth(), "x-client-authorization": `Bearer ${tokens.clientB}` }, "CLIENT_NOT_AUTHORISED"],
    ]) {
      const response = await fetch(base + path, {
        method: "POST",
        headers: { ...header, "content-type": "application/json" },
        body: JSON.stringify({ senderId: "Swedbank" }),
      });
      assert.equal(response.status, 200);
      const decision = await response.json();
      assert.equal(decision.action, "BLOCK");
      assert.equal(decision.reason, reason);
    }
  });
});

test("HTTP rejects forged account fields and invalid JSON requests", async () => {
  await withServer(async () => snapshot, async (base) => {
    const spoofed = await fetch(base + path, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ senderId: "Swedbank", clientAccountId: clientB }),
    });
    assert.equal(spoofed.status, 400);
    assert.equal((await spoofed.json()).error, "INVALID_SMS_REQUEST");

    const badJson = await fetch(base + path, {
      method: "POST", headers: { ...auth(), "content-type": "application/json" },
      body: "{broken",
    });
    assert.equal(badJson.status, 400);

    const badType = await fetch(base + path, {
      method: "POST", headers: { ...auth(), "content-type": "text/plain" },
      body: "hello",
    });
    assert.equal(badType.status, 415);

    const large = await fetch(base + path, {
      method: "POST", headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ senderId: "Swedbank", padding: "x".repeat(5000) }),
    });
    assert.equal(large.status, 413);

    const missingRoute = await fetch(base + "/v1/operators/Unknown/sms-check", {
      method: "POST", headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ senderId: "Swedbank" }),
    });
    assert.equal(missingRoute.status, 404);
  });
});

test("unavailable PostgreSQL adapter returns explicit BLOCK, never ALLOW", async () => {
  await withServer(async () => { throw new Error("synthetic database outage"); }, async (base) => {
    const response = await fetch(base + path, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ senderId: "Swedbank" }),
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      action: "BLOCK", reason: "SNAPSHOT_UNAVAILABLE",
      operatorId: "LMT", snapshotBlockNumber: null,
    });
  });
});

test("stale operator snapshot returns HTTP BLOCK/SNAPSHOT_STALE", async () => {
  await withServer(async () => ({ ...snapshot, syncedAtEpochSeconds: now - 61 }),
    async (base) => {
      const response = await fetch(base + path, {
        method: "POST",
        headers: { ...auth(), "content-type": "application/json" },
        body: JSON.stringify({ senderId: "Swedbank" }),
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).reason, "SNAPSHOT_STALE");
    });
});

test("HTTP evaluates freshness after the database returns", async () => {
  let clock = now;
  const loadSnapshot = async () => {
    clock += 60;
    return snapshot; // Already two seconds old when the request arrived.
  };
  await withServer(loadSnapshot, async (base) => {
    const response = await fetch(base + path, {
      method: "POST", headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ senderId: "Swedbank" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      action: "BLOCK", reason: "SNAPSHOT_STALE", operatorId: "LMT", snapshotBlockNumber: 789,
    });
  }, () => clock);
});
