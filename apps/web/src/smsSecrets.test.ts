import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyAggregatorIdentity, classifyClientIdentity, DEMO_AGGREGATOR_IDS, DEMO_CLIENT_IDS, normaliseSmsToken,
} from "./smsSecrets.ts";

const key = (c: string) => c.repeat(43);

test("accepts an optional Bearer prefix and refuses malformed keys", () => {
  assert.equal(normaliseSmsToken(`  Bearer ${key("a")} `), key("a"));
  assert.equal(normaliseSmsToken(`"${key("a")}"`), null);
  assert.equal(normaliseSmsToken("short"), null);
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

test("a client key must belong to its row's client account, whatever names the account may send with", () => {
  // Only the account the key belongs to decides. No SMS decision is involved,
  // so a name where aggregator A is allowed but this client is not (any name a
  // verifier allowed A for after registration) cannot make a right key look swapped.
  const as = (id: string | null) => ({ aggregator: null, client: id === null ? null : { id } });
  assert.equal(classifyClientIdentity("clientGood", as(DEMO_CLIENT_IDS.clientGood)), null);
  assert.equal(classifyClientIdentity("clientOther", as(DEMO_CLIENT_IDS.clientOther)), null);
  assert.equal(classifyClientIdentity("clientGood", as(DEMO_CLIENT_IDS.clientGood.toUpperCase())), null);
  // The two client keys swapped: both are valid, but in each other's rows.
  assert.equal(classifyClientIdentity("clientGood", as(DEMO_CLIENT_IDS.clientOther)), "SWAPPED");
  assert.equal(classifyClientIdentity("clientOther", as(DEMO_CLIENT_IDS.clientGood)), "SWAPPED");
  // A valid client key of an account this page does not know (a lab seeded with other IDs).
  assert.equal(classifyClientIdentity("clientGood", as("550e8400-e29b-41d4-a716-446655440000")), "OTHER_CLIENT");
  // Not a client key at all, for example an aggregator key.
  assert.equal(classifyClientIdentity("clientGood", as(null)), "NOT_CLIENT");
});
