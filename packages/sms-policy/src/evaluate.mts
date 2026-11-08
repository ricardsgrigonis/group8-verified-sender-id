/**
 * Local-only simulated SMS delivery decision.
 *
 * Inputs must be assembled by trusted server-side adapters:
 * - registry data is an authenticated local operator snapshot of chain state;
 * - aggregator principal comes from the authenticated ingress connection;
 * - client principal comes from independently verified aggregator account auth;
 * - client grants come from the off-chain application, not from SMS payloads.
 *
 * Do not call the chain per SMS. Caller-owned input is untrusted, even if it uses
 * the same shape as VerifiedPrincipal. The API adapter must establish the trust.
 */

export type DecisionReason =
  | "ALLOWED"
  | "INVALID_SENDER_ID"
  | "SNAPSHOT_UNAVAILABLE"
  | "SNAPSHOT_STALE"
  | "REGISTRY_INCONSISTENT"
  | "SENDER_NOT_REGISTERED"
  | "SENDER_REVOKED"
  | "SENDER_EXPIRED"
  | "AGGREGATOR_UNAUTHENTICATED"
  | "AGGREGATOR_NOT_AUTHORISED"
  | "CLIENT_UNAUTHENTICATED"
  | "CLIENT_NOT_AUTHORISED";

export type SmsDecision = Readonly<{
  action: "ALLOW" | "BLOCK";
  reason: DecisionReason;
  operatorId: string;
  snapshotBlockNumber: number | null;
}>;

export type SenderRegistration = Readonly<{
  /** Lowercase Sender ID matching the on-chain canonicalize() output. */
  canonicalSenderId: string;
  /** Opaque bytes32 organisation identifier represented as a canonical string. */
  organisationId: string;
  status: "ACTIVE" | "REVOKED";
  validUntilEpochSeconds: number;
  authorisedAggregatorIds: readonly string[];
}>;

export type ClientSenderGrant = Readonly<{
  /** Client grant is not on chain; this is trusted local application data. */
  canonicalSenderId: string;
  organisationId: string;
  aggregatorId: string;
  clientAccountId: string;
  active: boolean;
}>;

export type OperatorSnapshot = Readonly<{
  operatorId: string;
  /** Number of the last fully applied chain block; not a delivery receipt. */
  blockNumber: number;
  syncedAtEpochSeconds: number;
  registrations: readonly SenderRegistration[];
  clientGrants: readonly ClientSenderGrant[];
}>;

export type VerifiedPrincipal = Readonly<{
  /** This is supplied by a trusted auth adapter, never by the SMS payload. */
  id: string;
}>;

export type SmsAttempt = Readonly<{
  senderId: string;
  authenticatedAggregator: VerifiedPrincipal | null;
  authenticatedClient: VerifiedPrincipal | null;
}>;

export type EvaluationContext = Readonly<{
  operatorId: string;
  snapshot: OperatorSnapshot | null;
  attempt: SmsAttempt;
  nowEpochSeconds: number;
  maxSnapshotAgeSeconds: number;
}>;

/**
 * Mirrors SenderRegistry.canonicalize() in the MVP contract.
 * No trim, transliteration, Unicode folding, look-alike matching or key hashing.
 */
export function canonicalizeSenderId(senderId: string): string | null {
  if (typeof senderId !== "string" || senderId.length < 3 || senderId.length > 11) {
    return null;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]*[A-Za-z0-9]$/.test(senderId)) {
    return null;
  }
  if (!/[A-Za-z]/.test(senderId)) {
    return null;
  }
  return senderId.toLowerCase();
}

const validNonnegativeInteger = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;

/**
 * Deterministic, fail-closed operator policy. It neither contacts the blockchain
 * nor authenticates network credentials; the caller must provide trusted context.
 */
export function evaluateSms(context: EvaluationContext): SmsDecision {
  const { operatorId, attempt, snapshot, nowEpochSeconds, maxSnapshotAgeSeconds } = context;
  const base = { operatorId, snapshotBlockNumber: snapshot?.blockNumber ?? null };
  const block = (reason: DecisionReason): SmsDecision => ({ ...base, action: "BLOCK", reason });

  const sender = canonicalizeSenderId(attempt.senderId);
  if (sender === null) return block("INVALID_SENDER_ID");
  if (snapshot === null || snapshot.operatorId !== operatorId ||
    !validNonnegativeInteger(snapshot.blockNumber) ||
    !Array.isArray(snapshot.registrations) || !Array.isArray(snapshot.clientGrants)) {
    return block("SNAPSHOT_UNAVAILABLE");
  }
  if (!validNonnegativeInteger(nowEpochSeconds) ||
      !validNonnegativeInteger(maxSnapshotAgeSeconds) ||
      !validNonnegativeInteger(snapshot.syncedAtEpochSeconds) ||
      snapshot.syncedAtEpochSeconds > nowEpochSeconds ||
      nowEpochSeconds - snapshot.syncedAtEpochSeconds > maxSnapshotAgeSeconds) {
    return block("SNAPSHOT_STALE");
  }

  const matching = snapshot.registrations.filter((r) => r.canonicalSenderId === sender);
  if (matching.length > 1) return block("REGISTRY_INCONSISTENT");
  if (matching.length === 0) return block("SENDER_NOT_REGISTERED");
  const registration = matching[0]!;
  if (registration.status !== "ACTIVE") return block("SENDER_REVOKED");
  if (!validNonnegativeInteger(registration.validUntilEpochSeconds) ||
      registration.validUntilEpochSeconds <= nowEpochSeconds) return block("SENDER_EXPIRED");

  // Neither identity may be inferred from a claimed ID inside the SMS payload.
  const aggregatorId = attempt.authenticatedAggregator?.id;
  if (!aggregatorId || typeof aggregatorId !== "string") return block("AGGREGATOR_UNAUTHENTICATED");
  if (!registration.authorisedAggregatorIds.includes(aggregatorId)) {
    return block("AGGREGATOR_NOT_AUTHORISED");
  }
  const clientAccountId = attempt.authenticatedClient?.id;
  if (!clientAccountId || typeof clientAccountId !== "string") return block("CLIENT_UNAUTHENTICATED");

  // A grant binds a specific client to the aggregator, sender, and organisation;
  // another client of the same authorised aggregator must not inherit access.
  const authorised = snapshot.clientGrants.some((grant) =>
    grant.active === true &&
    grant.canonicalSenderId === sender &&
    grant.organisationId === registration.organisationId &&
    grant.aggregatorId === aggregatorId &&
    grant.clientAccountId === clientAccountId
  );
  if (!authorised) return block("CLIENT_NOT_AUTHORISED");

  return { ...base, action: "ALLOW", reason: "ALLOWED" };
}
