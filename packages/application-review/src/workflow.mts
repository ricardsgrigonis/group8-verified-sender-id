/**
 * M2 off-chain application and manual-review rules for an academic prototype.
 *
 * This module never signs an on-chain transaction and never authenticates an
 * HTTP caller. An API adapter must enforce actual principals/roles, supply
 * independently read reservations, and verify successful chain receipts.
 * This code is deterministic so the rules can be unit-tested in isolation.
 */
export type NameRiskCode =
  "PROTECTED_NAME" | "LOOKALIKE" | "BRAND_VARIANT" | "ALREADY_REGISTERED";
export type NameAssessment = {
  canonicalSenderId: string;
  result: "AVAILABLE" | "REVIEW_REQUIRED" | "RESERVED";
  reasons: NameRiskCode[];
};
export type ApplicationStatus =
  "SUBMITTED" | "UNDER_REVIEW" | "REJECTED" | "APPEALED" |
  "APPROVED_PENDING_CHAIN" | "ACTIVE";
export type MockKybStatus = "PENDING" | "VERIFIED" | "FAILED";
export type ApplicationRecord = Readonly<{
  id: string;
  organisationId: string;
  requestedSenderId: string;
  canonicalSenderId: string;
  nameAssessment: NameAssessment;
  status: ApplicationStatus;
  mockKybStatus: MockKybStatus;
  mockKybEvidenceRef: string | null;
  lastReviewerId: string | null;
  decisionReason: string | null;
  appeal: null | Readonly<{
    id: string;
    explanation: string;
    originalReviewerId: string;
    decidedBy: string | null;
    outcome: "OPEN" | "UPHELD" | "OVERTURNED";
  }>;
  chainTxHash: string | null;
}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^0x[0-9a-f]{64}$/i;
const PRINCIPAL = /^[a-z0-9][a-z0-9._:-]{0,79}$/i;

export function requireUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new Error(field + " must be a UUID");
  }
  return value.toLowerCase();
}
function requirePrincipal(value: unknown, field: string): string {
  if (typeof value !== "string" || !PRINCIPAL.test(value)) {
    throw new Error(field + " must be a trusted principal ID");
  }
  return value;
}
export function requireReviewText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0 ||
      value.length > 500) {
    throw new Error(field + " must be nonempty and at most 500 characters");
  }
  // PostgreSQL text and jsonb require Unicode scalar values and exclude U+0000.
  if (/[\u0000\uD800-\uDFFF]/u.test(value)) {
    throw new Error(field + " contains a character that cannot be stored");
  }
  return value.trim();
}
export function canonicalizeSenderId(senderId: unknown): string {
  if (typeof senderId !== "string" ||
      senderId.length < 3 || senderId.length > 11 ||
      /[^A-Za-z0-9 -]/.test(senderId) ||
      !/^[A-Za-z0-9].*[A-Za-z0-9]$/.test(senderId) ||
      !/[A-Za-z]/.test(senderId)) {
    throw new Error("Sender ID must match the 3-11 ASCII contract profile");
  }
  return senderId.toLowerCase();
}
function editDistance(a: string, b: string): number {
  const row = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}
export function assessSenderName(input: {
  senderId: unknown;
  registeredNames?: readonly string[];
  protectedNames?: readonly string[];
}): NameAssessment {
  const canonicalSenderId = canonicalizeSenderId(input.senderId);
  const registered = (input.registeredNames ?? []).map(canonicalizeSenderId);
  if (registered.includes(canonicalSenderId)) {
    return { canonicalSenderId, result: "RESERVED",
      reasons: ["ALREADY_REGISTERED"] };
  }
  const reasons = new Set<NameRiskCode>();
  for (const raw of input.protectedNames ?? []) {
    const brand = canonicalizeSenderId(raw);
    if (canonicalSenderId === brand) {
      reasons.add("PROTECTED_NAME");
    } else if (editDistance(canonicalSenderId, brand) <= 1) {
      reasons.add("LOOKALIKE");
    } else if (brand.length >= 4 && canonicalSenderId.startsWith(brand)) {
      reasons.add("BRAND_VARIANT");
    }
  }
  return {
    canonicalSenderId,
    result: reasons.size ? "REVIEW_REQUIRED" : "AVAILABLE",
    reasons: [...reasons],
  };
}
export function submitApplication(input: {
  id: unknown;
  organisationId: unknown;
  senderId: unknown;
  registeredNames?: readonly string[];
  protectedNames?: readonly string[];
}): ApplicationRecord {
  const id = requireUuid(input.id, "Application ID");
  if (typeof input.organisationId !== "string" ||
      !HASH.test(input.organisationId) ||
      /^0x0{64}$/i.test(input.organisationId)) {
    throw new Error("Organisation ID must be a nonzero bytes32");
  }
  const nameAssessment = assessSenderName(input);
  return {
    id, organisationId: input.organisationId.toLowerCase(),
    requestedSenderId: input.senderId as string,
    canonicalSenderId: nameAssessment.canonicalSenderId,
    nameAssessment, status: "SUBMITTED",
    mockKybStatus: "PENDING", mockKybEvidenceRef: null,
    lastReviewerId: null, decisionReason: null, appeal: null, chainTxHash: null,
  };
}
export function recordMockKyb(application: ApplicationRecord, input: {
  result: "VERIFIED" | "FAILED";
  evidenceRef: unknown;
}): ApplicationRecord {
  if (!["SUBMITTED", "UNDER_REVIEW", "APPEALED"].includes(application.status)) {
    throw new Error("KYB cannot change after a final decision without appeal");
  }
  if (!["VERIFIED", "FAILED"].includes(input.result)) {
    throw new Error("Invalid mock KYB result");
  }
  const evidenceRef = requireReviewText(input.evidenceRef, "Mock evidence reference");
  return {
    ...application,
    mockKybStatus: input.result,
    mockKybEvidenceRef: evidenceRef,
    status: application.status === "APPEALED" ? "APPEALED" : "UNDER_REVIEW",
  };
}
export function decideApplication(application: ApplicationRecord, input: {
  reviewerId: unknown;
  decision: "APPROVE" | "REJECT";
  reason: unknown;
  rightsEvidenceReviewed?: boolean;
}): ApplicationRecord {
  if (!["SUBMITTED", "UNDER_REVIEW", "APPEALED"].includes(application.status)) {
    throw new Error("Application is not awaiting a reviewer decision");
  }
  const reviewerId = requirePrincipal(input.reviewerId, "Reviewer ID");
  const reason = requireReviewText(input.reason, "Decision reason");
  let appeal = application.appeal;
  if (application.status === "APPEALED") {
    if (!appeal || appeal.outcome !== "OPEN" || appeal.decidedBy !== null ||
        !application.lastReviewerId || appeal.originalReviewerId !== application.lastReviewerId) {
      throw new Error("Application requires a consistent open appeal before a reviewer decision");
    }
    if (reviewerId === appeal.originalReviewerId) {
      throw new Error("Appeal must be decided by a different reviewer");
    }
    appeal = {
      ...appeal,
      decidedBy: reviewerId,
      outcome: input.decision === "APPROVE" ? "OVERTURNED" : "UPHELD",
    };
  }
  if (!["APPROVE", "REJECT"].includes(input.decision)) {
    throw new Error("Invalid decision");
  }
  if (input.decision === "APPROVE") {
    if (application.mockKybStatus !== "VERIFIED") {
      throw new Error("Verified mock KYB is required before approval");
    }
    if (application.nameAssessment.result === "RESERVED") {
      throw new Error("Already registered name cannot be approved");
    }
    if (application.nameAssessment.result === "REVIEW_REQUIRED" &&
        input.rightsEvidenceReviewed !== true) {
      throw new Error("Protected or similar name requires explicit rights review");
    }
  }
  return {
    ...application,
    status: input.decision === "APPROVE" ? "APPROVED_PENDING_CHAIN" : "REJECTED",
    lastReviewerId: reviewerId,
    decisionReason: reason,
    appeal,
  };
}
export function appealRejection(application: ApplicationRecord, input: {
  id: unknown;
  explanation: unknown;
}): ApplicationRecord {
  if (application.status !== "REJECTED" || !application.lastReviewerId ||
      application.appeal !== null) {
    throw new Error("Only an unappealed rejected application can be appealed");
  }
  return {
    ...application,
    status: "APPEALED",
    appeal: {
      id: requireUuid(input.id, "Appeal ID"),
      explanation: requireReviewText(input.explanation, "Appeal explanation"),
      originalReviewerId: application.lastReviewerId,
      decidedBy: null,
      outcome: "OPEN",
    },
  };
}
/**
 * Only a trusted blockchain adapter may call this after independently verifying
 * a successful SenderRegistered receipt, contract address, organisation ID and
 * exact canonical Sender ID on the expected chain. A client/API request must
 * NEVER be allowed to claim its own receipt confirmation.
 */
export function recordTrustedChainRegistration(
  application: ApplicationRecord,
  input: { transactionHash: unknown; canonicalSenderId: unknown },
): ApplicationRecord {
  if (application.status !== "APPROVED_PENDING_CHAIN") {
    throw new Error("Application needs approval before chain registration");
  }
  if (typeof input.transactionHash !== "string" ||
      !HASH.test(input.transactionHash)) {
    throw new Error("Invalid confirmed transaction hash");
  }
  if (canonicalizeSenderId(input.canonicalSenderId) !==
      application.canonicalSenderId) {
    throw new Error("Confirmed sender does not match approved application");
  }
  return { ...application, status: "ACTIVE",
    chainTxHash: input.transactionHash.toLowerCase() };
}
