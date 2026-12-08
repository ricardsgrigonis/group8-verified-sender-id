/**
 * Same-origin API client. The web server forwards /api/* to the NestJS
 * service, so the browser never needs cross-origin access to the API.
 */
export const API_BASE = "/api";

// ---------- Health ----------

export type Readiness = "ready" | "unavailable" | "unreachable";
export type ReadinessResult = { readiness: Readiness; latencyMs: number | null };

export async function checkReadiness(signal?: AbortSignal): Promise<ReadinessResult> {
  const started = performance.now();
  try {
    const response = await fetch(`${API_BASE}/readyz`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal,
    });
    const latencyMs = Math.round(performance.now() - started);
    if (response.ok) return { readiness: "ready", latencyMs };
    // 503 comes from NestJS itself; 502/504 mean the web server could not reach it.
    return response.status === 503
      ? { readiness: "unavailable", latencyMs }
      : { readiness: "unreachable", latencyMs: null };
  } catch (error) {
    if (isAbort(error)) throw error;
    return { readiness: "unreachable", latencyMs: null };
  }
}

// ---------- Authenticated requests ----------

export type ApiErrorCode =
  | "INVALID" | "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND"
  | "CONFLICT" | "UNAVAILABLE" | "NETWORK" | "UNKNOWN";
export type ApiError = { code: ApiErrorCode; status: number | null; detail: string | null; body?: unknown };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function codeFor(status: number): ApiErrorCode {
  if (status === 400) return "INVALID";
  if (status === 401) return "UNAUTHENTICATED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  if (status === 502 || status === 503 || status === 504) return "UNAVAILABLE";
  return "UNKNOWN";
}

function detailFrom(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const { message, error } = payload as { message?: unknown; error?: unknown };
  if (typeof message === "string") return message;
  if (Array.isArray(message)) return message.filter((m) => typeof m === "string").join("; ") || null;
  return typeof error === "string" ? error : null;
}

export async function apiRequest<T>(
  path: string,
  options: {
    token?: string | null;
    method?: "GET" | "POST";
    body?: unknown;
    signal?: AbortSignal;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResult<T>> {
  const { token, method = "GET", body, signal, headers: extra = {} } = options;
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal,
    });
  } catch (error) {
    if (isAbort(error)) throw error;
    return { ok: false, error: { code: "NETWORK", status: null, detail: null } };
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Non-JSON body; the status code decides.
  }
  if (response.ok) return { ok: true, data: payload as T };
  return {
    ok: false,
    error: { code: codeFor(response.status), status: response.status, detail: detailFrom(payload), body: payload },
  };
}

// ---------- Application types (see integrations/nest-api) ----------

export type ApplicationStatus =
  | "SUBMITTED" | "UNDER_REVIEW" | "REJECTED" | "APPEALED" | "APPROVED_PENDING_CHAIN" | "ACTIVE";
export type RiskCode = "PROTECTED_NAME" | "LOOKALIKE" | "BRAND_VARIANT" | "ALREADY_REGISTERED";
export type AssessmentResult = "AVAILABLE" | "REVIEW_REQUIRED" | "RESERVED";
export type KybStatus = "PENDING" | "VERIFIED" | "FAILED";
export type AppealOutcome = "OPEN" | "UPHELD" | "OVERTURNED";

export const APPLICATION_STATUSES: readonly ApplicationStatus[] = [
  "SUBMITTED", "UNDER_REVIEW", "REJECTED", "APPEALED", "APPROVED_PENDING_CHAIN", "ACTIVE",
];

export type NameAssessment = { result: AssessmentResult; reasons: RiskCode[] };

export type ApplicationSummary = {
  id: string;
  requestedSenderId: string;
  canonicalSenderId: string;
  status: ApplicationStatus;
  nameAssessment: NameAssessment;
  mockKybStatus: KybStatus;
  applicantId: string;
  appealOutcome: AppealOutcome | null;
  chainTxHash: string | null;
  createdAt: string;
  updatedAt: string;
};
export type ApplicationPage = { applications: ApplicationSummary[]; nextCursor: string | null };

export type ApplicationRecord = {
  id: string;
  organisationId: string;
  requestedSenderId: string;
  canonicalSenderId: string;
  nameAssessment: NameAssessment & { canonicalSenderId: string };
  status: ApplicationStatus;
  mockKybStatus: KybStatus;
  mockKybEvidenceRef: string | null;
  lastReviewerId: string | null;
  decisionReason: string | null;
  chainTxHash: string | null;
  appeal: null | {
    id: string;
    explanation: string;
    originalReviewerId: string;
    decidedBy: string | null;
    outcome: AppealOutcome;
  };
};

export type HistoryEntry = {
  sequence: string;
  actor_id: string;
  action: string;
  recorded_at: string;
  record: ApplicationRecord;
  details: Record<string, unknown>;
};
export type ApplicationDetail = {
  application: ApplicationRecord;
  history: HistoryEntry[];
  nextHistoryCursor: string | null;
};

// ---------- SMS companies allowed to use a name (verifier only) ----------

/** One aggregator's state for an active name. `authorised` is the registry's current answer. */
export type AggregatorState = {
  id: string;
  displayName: string;
  authorised: boolean;
  pending: { authorised: boolean; transactionHash: string } | null;
};
export type AggregatorChange = {
  aggregatorId: string;
  authorised: boolean;
  transactionHash: string | null;
  changed: boolean;
};

export function getAggregatorStates(applicationId: string, token: string, signal?: AbortSignal) {
  return apiRequest<{ aggregators: AggregatorState[] }>(`/applications/${applicationId}/aggregators`, { token, signal });
}

/** Retrying the same change is safe: the API reuses the transaction it signed first. */
export function setAggregatorAuthorisation(
  applicationId: string, aggregatorId: string, authorised: boolean, reason: string, token: string,
) {
  return apiRequest<AggregatorChange>(`/applications/${applicationId}/aggregators/${aggregatorId}`, {
    token, method: "POST", body: { authorised, reason },
  });
}

// ---------- Operators (see apps/sms-gateway and integrations/nest-api) ----------

export const OPERATORS = ["LMT", "Tele2", "Bite"] as const;
export type OperatorId = (typeof OPERATORS)[number];

export type SmsReason =
  | "ALLOWED" | "INVALID_SENDER_ID" | "SNAPSHOT_UNAVAILABLE" | "SNAPSHOT_STALE"
  | "REGISTRY_INCONSISTENT" | "SENDER_NOT_REGISTERED" | "SENDER_REVOKED" | "SENDER_EXPIRED"
  | "AGGREGATOR_UNAUTHENTICATED" | "AGGREGATOR_NOT_AUTHORISED"
  | "CLIENT_UNAUTHENTICATED" | "CLIENT_NOT_AUTHORISED";

export type SmsDecision = {
  action: "ALLOW" | "BLOCK";
  reason: SmsReason;
  operatorId: OperatorId;
  snapshotBlockNumber: number | null;
};

/** An SMS check sends the aggregator and client credentials in separate headers. */
export function smsCheck(
  operator: OperatorId,
  senderId: string,
  credentials: { aggregator?: string | null; client?: string | null },
  signal?: AbortSignal,
) {
  return apiRequest<SmsDecision>(`/v1/operators/${operator}/sms-check`, {
    method: "POST",
    body: { senderId },
    signal,
    token: credentials.aggregator ?? null,
    headers: credentials.client ? { "X-Client-Authorization": `Bearer ${credentials.client}` } : {},
  });
}

/** GET /session: the actor a review token belongs to. */
export type SessionIdentity = { id: string; role: "applicant" | "reviewer"; organisation: string | null };

export function getSession(token: string, signal?: AbortSignal) {
  return apiRequest<SessionIdentity>("/session", { token, signal });
}

/** GET /v1/sms-identity: whose SMS keys these are; null when not recognised. */
export type SmsIdentity = { aggregator: { id: string } | null; client: { id: string } | null };

export function getSmsIdentity(
  credentials: { aggregator?: string | null; client?: string | null },
  signal?: AbortSignal,
) {
  return apiRequest<SmsIdentity>("/v1/sms-identity", {
    signal,
    token: credentials.aggregator ?? null,
    headers: credentials.client ? { "X-Client-Authorization": `Bearer ${credentials.client}` } : {},
  });
}

export type PublicRegistration = {
  canonicalSenderId: string;
  status: "ACTIVE" | "REVOKED";
  validUntilEpochSeconds: number;
  authorisedAggregators: { id: string; displayName: string | null }[];
};

export type OperatorSnapshot = {
  operatorId: OperatorId;
  available: boolean;
  blockNumber: number | null;
  syncedAt: string | null;
  ageSeconds: number | null;
  maxAgeSeconds: number;
  fresh: boolean;
  registrationCount: number;
  registrations: PublicRegistration[];
};

export function getSnapshot(operator: OperatorId, signal?: AbortSignal) {
  return apiRequest<OperatorSnapshot>(`/v1/operators/${operator}/snapshot`, { signal });
}
