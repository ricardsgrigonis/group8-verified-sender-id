/**
 * SMS participant keys: the `sms` part of the sandbox's `tokens` tool output.
 *
 * Every key looks alike, so a key pasted into the wrong row is easy to miss.
 * Each key is checked against the participant it belongs to
 * (GET /v1/sms-identity): the aggregator for an aggregator row, the client
 * account for a client row. Whose key it is does not depend on which names
 * that participant may send with, so no SMS decision is involved: an SMS
 * check for a name where the client has no permission says nothing about
 * whose key it is.
 * These rules are pure so they can be unit-tested.
 */
import type { SmsIdentity } from "./api.ts";

export const SMS_CREDENTIAL_IDS = ["aggregatorA", "aggregatorB", "clientGood", "clientOther"] as const;
export type SmsCredentialId = (typeof SMS_CREDENTIAL_IDS)[number];
export type AggregatorRow = "aggregatorA" | "aggregatorB";
export type ClientRow = "clientGood" | "clientOther";

/**
 * The demo aggregators' fixed IDs: keccak256 of "Group8 Demo Aggregator A" and
 * "Group8 Demo Aggregator B", as apps/sms-gateway/seed-fixture.mjs creates
 * them. Every lab and sandbox uses these same two IDs.
 */
export const DEMO_AGGREGATOR_IDS: Readonly<Record<AggregatorRow, string>> = {
  aggregatorA: "0xa835c0257006e2a200df04fe066f2111f68ead11a9c1ba954a962558e6218a43",
  aggregatorB: "0x3f6ef0459a2e8e95b2dd5c61a1f5eb807543793bdaea344b7149ad5e2f922b87",
};

/**
 * The demo client accounts' fixed IDs, as apps/sms-gateway/seed-fixture.mjs
 * creates them: clientGood is granted the seeded name, clientOther is not.
 * Every lab and sandbox seeded since the IDs became fixed uses these two.
 */
export const DEMO_CLIENT_IDS: Readonly<Record<ClientRow, string>> = {
  clientGood: "9b1f6a52-3c0e-4d7a-8f21-5a6e0c4d1a01",
  clientOther: "9b1f6a52-3c0e-4d7a-8f21-5a6e0c4d1a02",
};

export type SmsVerifyError =
  | "FORMAT"          // not a well-formed key
  | "DUPLICATE"       // already saved in another row or used as an actor token
  | "NOT_AGGREGATOR"  // not recognised as an aggregator key
  | "OTHER_AGGREGATOR" // a valid aggregator key, but of another aggregator than the row's
  | "NOT_CLIENT"      // not recognised as a client account key
  | "SWAPPED"         // the other demo client's key
  | "OTHER_CLIENT"    // a valid client key, but of neither demo client account
  | "UNAVAILABLE";    // the API could not be asked

export function normaliseSmsToken(input: string): string | null {
  const token = input.trim().replace(/^Bearer\s+/i, "");
  return /^[A-Za-z0-9_\-.~]{32,128}$/.test(token) ? token : null;
}

/** Whether the key in an aggregator row belongs to that row's aggregator. */
export function classifyAggregatorIdentity(row: AggregatorRow, identity: SmsIdentity): SmsVerifyError | null {
  if (!identity.aggregator) return "NOT_AGGREGATOR";
  return identity.aggregator.id.toLowerCase() === DEMO_AGGREGATOR_IDS[row] ? null : "OTHER_AGGREGATOR";
}

/** Whether the key in a client row belongs to that row's client account. */
export function classifyClientIdentity(row: ClientRow, identity: SmsIdentity): SmsVerifyError | null {
  if (!identity.client) return "NOT_CLIENT";
  const id = identity.client.id.toLowerCase();
  if (id === DEMO_CLIENT_IDS[row]) return null;
  const otherRow: ClientRow = row === "clientGood" ? "clientOther" : "clientGood";
  return id === DEMO_CLIENT_IDS[otherRow] ? "SWAPPED" : "OTHER_CLIENT";
}
