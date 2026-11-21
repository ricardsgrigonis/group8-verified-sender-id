/**
 * SMS participant keys from infra/besu/generated/api/secrets.json.
 *
 * Every key looks alike, so a key pasted into the wrong row is easy to miss.
 * Each key is verified with a read-only SMS check: the operator's decision
 * shows whether it recognised the key as an aggregator or a client account.
 * These rules are pure so they can be unit-tested.
 */
import type { PublicRegistration, SmsReason } from "./api.ts";

export const SMS_CREDENTIAL_IDS = ["aggregatorA", "aggregatorB", "clientGood", "clientOther"] as const;
export type SmsCredentialId = (typeof SMS_CREDENTIAL_IDS)[number];

export type SmsVerifyError =
  | "FORMAT"          // not a well-formed key
  | "DUPLICATE"       // already saved in another row or used as an actor token
  | "NOT_AGGREGATOR"  // operator did not recognise it as an aggregator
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

/** Decision for an SMS sent with this key as the aggregator and no client key. */
export function classifyAggregatorCheck(reason: SmsReason): SmsVerifyError | null {
  if (BEFORE_AGGREGATOR.has(reason)) return "UNAVAILABLE";
  return reason === "AGGREGATOR_UNAUTHENTICATED" ? "NOT_AGGREGATOR" : null;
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
