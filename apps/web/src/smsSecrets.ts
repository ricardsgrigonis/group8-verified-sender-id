/**
 * SMS participant keys from infra/besu/generated/api/secrets.json.
 *
 * Every key looks alike, so a key pasted into the wrong row is easy to miss.
 * Aggregator keys are checked against the aggregator they belong to
 * (GET /v1/sms-identity). Client keys are checked with a read-only SMS check:
 * the operator's decision shows which permission the client account has.
 * These rules are pure so they can be unit-tested.
 */
import type { PublicRegistration, SmsIdentity, SmsReason } from "./api.ts";

export const SMS_CREDENTIAL_IDS = ["aggregatorA", "aggregatorB", "clientGood", "clientOther"] as const;
export type SmsCredentialId = (typeof SMS_CREDENTIAL_IDS)[number];
export type AggregatorRow = "aggregatorA" | "aggregatorB";

/**
 * The demo aggregators' fixed IDs: keccak256 of "Group8 Demo Aggregator A" and
 * "Group8 Demo Aggregator B", as apps/sms-gateway/seed-fixture.mjs creates
 * them. Every lab and sandbox uses these same two IDs.
 */
export const DEMO_AGGREGATOR_IDS: Readonly<Record<AggregatorRow, string>> = {
  aggregatorA: "0xa835c0257006e2a200df04fe066f2111f68ead11a9c1ba954a962558e6218a43",
  aggregatorB: "0x3f6ef0459a2e8e95b2dd5c61a1f5eb807543793bdaea344b7149ad5e2f922b87",
};

export type SmsVerifyError =
  | "FORMAT"          // not a well-formed key
  | "DUPLICATE"       // already saved in another row or used as an actor token
  | "NOT_AGGREGATOR"  // operator did not recognise it as an aggregator
  | "OTHER_AGGREGATOR" // a valid aggregator key, but of another aggregator than the row's
  | "NOT_CLIENT"      // operator did not recognise it as a client account
  | "SWAPPED"         // a valid client key, but with the other row's permission
  | "NEED_AGGREGATOR" // client rows are verified through aggregator A
  | "NO_TEST_SENDER"  // no active registered name to test with
  | "UNAVAILABLE";    // the operator could not decide (stale copy, network)

export function normaliseSmsToken(input: string): string | null {
  const token = input.trim().replace(/^Bearer\s+/i, "");
  return /^[A-Za-z0-9_\-.~]{32,128}$/.test(token) ? token : null;
}

/**
 * Active, unexpired names from an operator copy, those with an authorised
 * aggregator first: only they let a check reach the client step.
 */
export function testSenders(registrations: readonly PublicRegistration[], nowEpochSeconds: number): string[] {
  return registrations
    .filter((r) => r.status === "ACTIVE" && r.validUntilEpochSeconds > nowEpochSeconds)
    .sort((a, b) => b.authorisedAggregators.length - a.authorisedAggregators.length)
    .map((r) => r.canonicalSenderId);
}

// Reasons decided before the aggregator step say nothing about the key.
const BEFORE_AGGREGATOR = new Set<SmsReason>([
  "INVALID_SENDER_ID", "SNAPSHOT_UNAVAILABLE", "SNAPSHOT_STALE", "REGISTRY_INCONSISTENT",
  "SENDER_NOT_REGISTERED", "SENDER_REVOKED", "SENDER_EXPIRED",
]);

/** Whether the key in an aggregator row belongs to that row's aggregator. */
export function classifyAggregatorIdentity(row: AggregatorRow, identity: SmsIdentity): SmsVerifyError | null {
  if (!identity.aggregator) return "NOT_AGGREGATOR";
  return identity.aggregator.id.toLowerCase() === DEMO_AGGREGATOR_IDS[row] ? null : "OTHER_AGGREGATOR";
}

/**
 * Decision for an SMS sent with aggregator A and this key as the client.
 * "Klients ar atļauju" must be allowed; "Klients bez atļaujas" must not be.
 */
export function classifyClientCheck(
  id: "clientGood" | "clientOther",
  reason: SmsReason,
): SmsVerifyError | "RETRY_OTHER_SENDER" | null {
  if (BEFORE_AGGREGATOR.has(reason) || reason === "AGGREGATOR_UNAUTHENTICATED") return "UNAVAILABLE";
  // Aggregator A is not authorised for this name: try the next test sender.
  if (reason === "AGGREGATOR_NOT_AUTHORISED") return "RETRY_OTHER_SENDER";
  if (reason === "CLIENT_UNAUTHENTICATED") return "NOT_CLIENT";
  if (id === "clientGood") return reason === "ALLOWED" ? null : "SWAPPED";
  return reason === "CLIENT_NOT_AUTHORISED" ? null : "SWAPPED";
}
