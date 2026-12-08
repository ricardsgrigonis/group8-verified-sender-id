import assert from "node:assert/strict";
import test from "node:test";
import type { PublicRegistration } from "./api.ts";
import {
  classifyAggregatorIdentity, classifyClientCheck, DEMO_AGGREGATOR_IDS, normaliseSmsToken, testSenders,
} from "./smsSecrets.ts";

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

test("an aggregator key must belong to its row's aggregator", () => {
  const as = (id: string | null) => ({ aggregator: id === null ? null : { id }, client: null });
  assert.equal(classifyAggregatorIdentity("aggregatorA", as(DEMO_AGGREGATOR_IDS.aggregatorA)), null);
  assert.equal(classifyAggregatorIdentity("aggregatorB", as(DEMO_AGGREGATOR_IDS.aggregatorB)), null);
  assert.equal(classifyAggregatorIdentity("aggregatorA", as(DEMO_AGGREGATOR_IDS.aggregatorA.toUpperCase().replace("0X", "0x"))), null);
  // A and B swapped: both keys are valid, but in each other's rows.
  assert.equal(classifyAggregatorIdentity("aggregatorA", as(DEMO_AGGREGATOR_IDS.aggregatorB)), "OTHER_AGGREGATOR");
  assert.equal(classifyAggregatorIdentity("aggregatorB", as(DEMO_AGGREGATOR_IDS.aggregatorA)), "OTHER_AGGREGATOR");
  assert.equal(classifyAggregatorIdentity("aggregatorA", as("0x" + "0".repeat(63) + "1")), "OTHER_AGGREGATOR");
  // Not an aggregator key at all, for example a client key.
  assert.equal(classifyAggregatorIdentity("aggregatorA", as(null)), "NOT_AGGREGATOR");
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
