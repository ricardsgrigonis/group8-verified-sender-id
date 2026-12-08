import assert from "node:assert/strict";
import test from "node:test";
import type { PublicRegistration } from "./api.ts";
import { classifyAggregatorCheck, classifyClientCheck, normaliseSmsToken, testSenders } from "./smsSecrets.ts";

const key = (c: string) => c.repeat(43);
const registration = (name: string, overrides: Partial<PublicRegistration> = {}): PublicRegistration => ({
  canonicalSenderId: name,
  status: "ACTIVE",
  validUntilEpochSeconds: 2_000,
  authorisedAggregators: [],
  ...overrides,
});

test("accepts an optional Bearer prefix and refuses malformed keys", () => {
  assert.equal(normaliseSmsToken(`  Bearer ${key("a")} `), key("a"));
  assert.equal(normaliseSmsToken(`"${key("a")}"`), null);
  assert.equal(normaliseSmsToken("short"), null);
});

test("tests with active unexpired names, those with an aggregator first", () => {
  const names = testSenders([
    registration("plain"),
    registration("revoked", { status: "REVOKED", authorisedAggregators: [{ id: "0x1", displayName: null }] }),
    registration("expired", { validUntilEpochSeconds: 500 }),
    registration("routed", { authorisedAggregators: [{ id: "0x1", displayName: "A" }] }),
  ], 1_000);
  assert.deepEqual(names, ["routed", "plain"]);
});

test("an aggregator key is valid once the operator recognises it", () => {
  for (const reason of ["AGGREGATOR_NOT_AUTHORISED", "CLIENT_UNAUTHENTICATED", "ALLOWED"] as const) {
    assert.equal(classifyAggregatorCheck(reason), null, reason);
  }
  assert.equal(classifyAggregatorCheck("AGGREGATOR_UNAUTHENTICATED"), "NOT_AGGREGATOR");
  assert.equal(classifyAggregatorCheck("SNAPSHOT_STALE"), "UNAVAILABLE");
});

test("client keys must match the permission their row promises", () => {
  assert.equal(classifyClientCheck("clientGood", "ALLOWED"), null);
  assert.equal(classifyClientCheck("clientOther", "CLIENT_NOT_AUTHORISED"), null);
  assert.equal(classifyClientCheck("clientGood", "CLIENT_NOT_AUTHORISED"), "SWAPPED");
  assert.equal(classifyClientCheck("clientOther", "ALLOWED"), "SWAPPED");
  assert.equal(classifyClientCheck("clientGood", "CLIENT_UNAUTHENTICATED"), "NOT_CLIENT");
  assert.equal(classifyClientCheck("clientOther", "AGGREGATOR_NOT_AUTHORISED"), "RETRY_OTHER_SENDER");
  assert.equal(classifyClientCheck("clientGood", "SNAPSHOT_STALE"), "UNAVAILABLE");
});
