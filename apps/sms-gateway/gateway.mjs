/**
 * Framework-independent M1 SMS gateway core.
 *
 * Authentication principals originate from separately presented, locally
 * configured credentials. Never accept an aggregator/client ID from the SMS
 * body as an authenticated identity.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { evaluateSms } from "../../packages/sms-policy/src/evaluate.mts";

export const OPERATOR_IDS = Object.freeze(["LMT", "Tele2", "Bite"]);
const DIGEST = /^[a-f0-9]{64}$/;
const AGGREGATOR_ID = /^0x[a-fA-F0-9]{64}$/;
const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TOKEN_LENGTH = 128;

export function validateCredentialConfig(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Missing trusted credential configuration");
  }
  const validateGroup = (rows, pattern, label) => {
    if (!Array.isArray(rows) || rows.length < 2 || rows.length > 100) {
      throw new Error(`Invalid ${label} credential allowlist`);
    }
    const used = new Set();
    return rows.map((row) => {
      if (!row || typeof row !== "object" || typeof row.id !== "string" ||
          typeof row.sha256 !== "string" || !pattern.test(row.id) ||
          !DIGEST.test(row.sha256) || used.has(row.sha256)) {
        throw new Error(`Invalid or duplicate ${label} credential`);
      }
      used.add(row.sha256);
      return { id: row.id.toLowerCase(), digest: Buffer.from(row.sha256, "hex") };
    });
  };
  const aggregators = validateGroup(input.aggregators, AGGREGATOR_ID, "aggregator");
  const clients = validateGroup(input.clients, CLIENT_ID, "client");
  const aggregatorHashes = new Set(aggregators.map((entry) => entry.digest.toString("hex")));
  if (clients.some((entry) => aggregatorHashes.has(entry.digest.toString("hex")))) {
    throw new Error("One bearer credential must never authenticate both identity types");
  }
  return { aggregators, clients };
}

export function bearerToken(header) {
  if (typeof header !== "string") return null;
  const match = /^Bearer ([A-Za-z0-9_\-.~]{32,128})$/.exec(header);
  return match ? match[1] : null;
}

export function identifyPrincipal(header, credentials) {
  const token = bearerToken(header);
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  const digest = createHash("sha256").update(token, "utf8").digest();
  let matched = null;
  for (const entry of credentials) {
    if (timingSafeEqual(digest, entry.digest)) matched = entry.id;
  }
  return matched === null ? null : { id: matched };
}

/**
 * Only the sender name originates from the caller. Identity and permissions
 * come from credential checks and the operator's local PostgreSQL snapshot.
 */
export async function decideSms({ operatorId, body, headers, credentials, loadSnapshot,
  nowEpochSeconds = () => Math.floor(Date.now() / 1000), maxSnapshotAgeSeconds = 60 }) {
  if (!OPERATOR_IDS.includes(operatorId)) {
    return { httpStatus: 404, body: { error: "UNKNOWN_OPERATOR" } };
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof body.senderId !== "string" ||
      Object.keys(body).some((key) => key !== "senderId")) {
    return { httpStatus: 400, body: { error: "INVALID_SMS_REQUEST" } };
  }
  const aggregator = identifyPrincipal(headers.authorization, credentials.aggregators);
  const client = identifyPrincipal(headers["x-client-authorization"], credentials.clients);
  // Query exclusively the operator's local read model, not the blockchain.
  const snapshot = await loadSnapshot(operatorId);
  const decision = evaluateSms({
    operatorId,
    snapshot,
    attempt: {
      senderId: body.senderId,
      authenticatedAggregator: aggregator,
      authenticatedClient: client,
    },
    // The snapshot may have changed or expired while the database read was in flight.
    nowEpochSeconds: typeof nowEpochSeconds === "function" ? nowEpochSeconds() : nowEpochSeconds,
    maxSnapshotAgeSeconds,
  });
  return { httpStatus: 200, body: decision };
}
