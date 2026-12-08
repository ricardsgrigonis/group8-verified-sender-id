import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { keccak256, toUtf8Bytes } from "ethers";
import type { PoolClient } from "pg";
import { SnapshotService } from "./snapshot.service.js";
import { ApplicationChain } from "./application-chain.js";
import { mockKyb, type Principal } from "./application-identity.js";
import { encodeListCursor, type ListQuery } from "./application-list.js";
import {
  appealRejection, assessSenderName, canonicalizeSenderId, decideApplication,
  recordMockKyb, recordTrustedChainRegistration, requireReviewText, requireUuid, submitApplication,
  type ApplicationRecord,
} from "@trusted-sender/application-review";

type Stored = {
  record: ApplicationRecord;
  applicant_id: string;
  signed_registration: string | null;
};

const loadApplication = `
  SELECT a.applicant_principal_id AS applicant_id, a.signed_registration,
    jsonb_build_object(
      'id', a.application_id, 'organisationId', a.organisation_id,
      'requestedSenderId', a.requested_sender_id, 'canonicalSenderId', a.canonical_sender_id,
      'nameAssessment', jsonb_build_object(
        'canonicalSenderId', a.canonical_sender_id, 'result', a.name_assessment, 'reasons', a.risk_codes
      ),
      'status', a.status, 'mockKybStatus', a.mock_kyb_status, 'mockKybEvidenceRef', a.mock_kyb_evidence_ref,
      'lastReviewerId', a.last_reviewer_id, 'decisionReason', a.decision_reason,
      'chainTxHash', a.chain_tx_hash,
      'appeal', CASE WHEN ap.appeal_id IS NOT NULL THEN jsonb_build_object(
        'id', ap.appeal_id, 'explanation', ap.explanation, 'originalReviewerId', ap.original_reviewer_id,
        'decidedBy', ap.decided_by, 'outcome', ap.outcome
      ) END
    ) AS record
  FROM sender_applications a
  LEFT JOIN sender_application_appeals ap USING (application_id)
  WHERE a.application_id = $1
`;
// Newest first. Applicants are limited to their own submissions, matching lookup().
const listApplications = `
  SELECT a.application_id AS id, a.requested_sender_id, a.canonical_sender_id, a.status,
    a.name_assessment, a.risk_codes, a.mock_kyb_status, a.applicant_principal_id,
    a.chain_tx_hash, ap.outcome AS appeal_outcome,
    to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
    to_char(a.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
  FROM sender_applications a
  LEFT JOIN sender_application_appeals ap USING (application_id)
  WHERE ($1::text IS NULL OR a.applicant_principal_id = $1)
    AND ($2::text[] IS NULL OR a.status = ANY($2::text[]))
    AND ($3::timestamptz IS NULL OR (a.created_at, a.application_id) < ($3::timestamptz, $4::uuid))
  ORDER BY a.created_at DESC, a.application_id DESC
  LIMIT $5
`;
type ListedRow = {
  id: string; requested_sender_id: string; canonical_sender_id: string; status: string;
  name_assessment: string; risk_codes: string[]; mock_kyb_status: string; applicant_principal_id: string;
  chain_tx_hash: string | null; appeal_outcome: string | null; created_at: string; updated_at: string;
};
type Body = Record<string, unknown>;

function applyRule<T>(errorType: typeof BadRequestException | typeof ConflictException, operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    throw new errorType((error as Error).message);
  }
}

@Injectable()
export class ApplicationService {
  constructor(private readonly db: SnapshotService, private readonly chain: ApplicationChain) {}

  private async withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.db.connect();
    let discardClient = false;
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The next borrower cannot safely use a connection with an unknown transaction state.
        discardClient = true;
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  }

  private async lookup(client: PoolClient, id: string, principal: Principal): Promise<Stored> {
    applyRule(BadRequestException, () => requireUuid(id, "Application ID"));
    // Use a separate statement to lock the parent first. At READ COMMITTED a
    // join started before a concurrent appeal commits can see an older child.
    const locked = await client.query(`
      SELECT application_id FROM sender_applications
      WHERE application_id = $1 AND ($2::text IS NULL OR applicant_principal_id = $2)
      FOR UPDATE
    `, [id, principal.role === "applicant" ? principal.id : null]);
    if (!locked.rowCount) throw new NotFoundException("Application not found");
    const { rows: [row] } = await client.query<Stored>(loadApplication, [id]);
    return row;
  }

  private async audit(
    client: PoolClient, record: ApplicationRecord, actor: Principal, action: string, details = {},
  ): Promise<void> {
    await client.query(
      "INSERT INTO sender_application_audit (application_id, actor_id, action, record, details) VALUES ($1,$2,$3,$4,$5)",
      [record.id, actor.id, action, record, details],
    );
  }

  private async save(client: PoolClient, record: ApplicationRecord): Promise<void> {
    await client.query(`
      UPDATE sender_applications
      SET name_assessment = $2, risk_codes = $3, status = $4, mock_kyb_status = $5,
          mock_kyb_evidence_ref = $6, last_reviewer_id = $7, decision_reason = $8,
          chain_tx_hash = $9, updated_at = clock_timestamp()
      WHERE application_id = $1
    `, [
      record.id, record.nameAssessment.result, record.nameAssessment.reasons, record.status, record.mockKybStatus,
      record.mockKybEvidenceRef, record.lastReviewerId, record.decisionReason, record.chainTxHash,
    ]);
  }

  private async protectedNames(client: PoolClient): Promise<string[]> {
    const { rows } = await client.query<{ canonical_sender_id: string }>(
      "SELECT canonical_sender_id FROM protected_sender_names ORDER BY canonical_sender_id",
    );
    return rows.map((row) => row.canonical_sender_id);
  }

  async submit(body: Body, principal: Principal): Promise<ApplicationRecord> {
    const canonical = applyRule(BadRequestException, () => canonicalizeSenderId(body.senderId));
    const reserved = await this.chain.reserved(canonical);
    return this.withTransaction(async (client) => {
      const record = submitApplication({
        id: randomUUID(), organisationId: keccak256(toUtf8Bytes(principal.organisation!)),
        senderId: body.senderId, protectedNames: await this.protectedNames(client),
        registeredNames: reserved ? [canonical] : [],
      });
      await client.query(`
        INSERT INTO sender_applications
          (application_id, organisation_id, applicant_principal_id, requested_sender_id,
           canonical_sender_id, name_assessment, risk_codes)
        VALUES ($1,$2,$3,$4,$5,$6,$7)
      `, [
        record.id, record.organisationId, principal.id, record.requestedSenderId,
        canonical, record.nameAssessment.result, record.nameAssessment.reasons,
      ]);
      await this.audit(client, record, principal, "SUBMITTED");
      return record;
    });
  }

  async get(id: string, principal: Principal, after: unknown = "0") {
    // PostgreSQL bigint sequences can exceed the exact integer range of JavaScript numbers.
    if (typeof after !== "string" || !/^[0-9]{1,19}$/.test(after) || BigInt(after) > 9223372036854775807n) {
      throw new BadRequestException("Invalid audit history cursor");
    }
    const pageSize = 50;
    return this.withTransaction(async (client) => {
      const { record } = await this.lookup(client, id, principal);
      const history = await client.query(
        `SELECT sequence, actor_id, action, recorded_at, record, details
         FROM sender_application_audit
         WHERE application_id = $1 AND sequence > $2
         ORDER BY sequence LIMIT $3`,
        [id, after, pageSize + 1],
      );
      const rows = history.rows.slice(0, pageSize);
      const nextHistoryCursor = history.rows.length > pageSize ? rows[pageSize - 1].sequence : null;
      return { application: record, history: rows, nextHistoryCursor };
    });
  }

  async list(principal: Principal, query: ListQuery) {
    return this.withTransaction(async (client) => {
      const { rows } = await client.query<ListedRow>(listApplications, [
        principal.role === "applicant" ? principal.id : null,
        query.statuses,
        query.before?.createdAt ?? null,
        query.before?.id ?? null,
        query.limit + 1,
      ]);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        applications: page.map((row) => ({
          id: row.id,
          requestedSenderId: row.requested_sender_id,
          canonicalSenderId: row.canonical_sender_id,
          status: row.status,
          nameAssessment: { result: row.name_assessment, reasons: row.risk_codes },
          mockKybStatus: row.mock_kyb_status,
          applicantId: row.applicant_principal_id,
          appealOutcome: row.appeal_outcome,
          chainTxHash: row.chain_tx_hash,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        })),
        nextCursor: rows.length > query.limit && last
          ? encodeListCursor({ createdAt: last.created_at, id: last.id })
          : null,
      };
    });
  }

  private async update(
    id: string, principal: Principal, action: string,
    change: (row: Stored, client: PoolClient) => Promise<{ record: ApplicationRecord; details?: object }>,
  ): Promise<ApplicationRecord> {
    return this.withTransaction(async (client) => {
      const { record, details } = await change(await this.lookup(client, id, principal), client);
      await this.save(client, record);
      await this.audit(client, record, principal, action, details);
      return record;
    });
  }

  verify(id: string, body: Body, principal: Principal) {
    return this.update(id, principal, "MOCK_KYB_CHECKED", async ({ record, applicant_id }) => {
      const details = mockKyb(applicant_id, record.organisationId, body.evidenceRef);
      return { record: applyRule(ConflictException, () => recordMockKyb(record, details)), details };
    });
  }

  decide(id: string, body: Body, principal: Principal) {
    if (body.decision !== "APPROVE" && body.decision !== "REJECT") {
      throw new BadRequestException("Decision must be APPROVE or REJECT");
    }
    const reason = applyRule(BadRequestException, () => requireReviewText(body.reason, "Decision reason"));
    const decision = body.decision;
    const rightsEvidenceReviewed = body.rightsEvidenceReviewed === true;
    return this.update(id, principal, decision === "APPROVE" ? "APPROVED" : "REJECTED", async ({ record }, client) => {
      if (decision === "APPROVE" && await this.chain.reserved(record.canonicalSenderId)) {
        throw new ConflictException("Sender ID already reserved");
      }
      const refreshed = decision === "APPROVE"
        ? { ...record, nameAssessment: assessSenderName({
          senderId: record.canonicalSenderId, protectedNames: await this.protectedNames(client),
        }) }
        : record;
      const next = applyRule(ConflictException, () => decideApplication(refreshed, {
        reviewerId: principal.id, decision, reason, rightsEvidenceReviewed,
      }));
      await client.query(`
        INSERT INTO sender_application_reviews
          (review_id, application_id, reviewer_principal_id, decision, decision_reason, rights_evidence_reviewed)
        VALUES ($1,$2,$3,$4,$5,$6)
      `, [randomUUID(), id, principal.id, decision, next.decisionReason, rightsEvidenceReviewed]);
      if (record.status === "APPEALED" && next.appeal) {
        await client.query(`
          UPDATE sender_application_appeals SET decided_by = $2, outcome = $3, decided_at = clock_timestamp()
          WHERE application_id = $1
        `, [id, principal.id, next.appeal.outcome]);
      }
      return { record: next, details: { rightsEvidenceReviewed } };
    }).catch((error: unknown) => {
      if ((error as { constraint?: string }).constraint === "sender_application_approved_name_idx") {
        throw new ConflictException("Another approved application already holds this name");
      }
      throw error;
    });
  }

  appeal(id: string, body: Body, principal: Principal) {
    const explanation = applyRule(BadRequestException, () => requireReviewText(body.explanation, "Appeal explanation"));
    return this.update(id, principal, "APPEAL_SUBMITTED", async ({ record }, client) => {
      const next = applyRule(ConflictException, () => appealRejection(record, { id: randomUUID(), explanation }));
      const appeal = next.appeal!;
      await client.query(`
        INSERT INTO sender_application_appeals (appeal_id, application_id, explanation, original_reviewer_id)
        VALUES ($1,$2,$3,$4)
      `, [appeal.id, id, appeal.explanation, appeal.originalReviewerId]);
      return { record: next };
    });
  }

  async register(id: string, principal: Principal): Promise<ApplicationRecord> {
    const { record, raw } = await this.withTransaction(async (client) => {
      // PostgreSQL releases the nonce-allocation lock on commit, rollback or disconnect.
      const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock(13378, 2) AS locked");
      if (!lock.rows[0]?.locked) throw new ConflictException("Registration in progress, retry later");
      const row = await this.lookup(client, id, principal);
      if (row.record.status === "ACTIVE") return { record: row.record, raw: null };
      if (row.record.status !== "APPROVED_PENDING_CHAIN") throw new ConflictException("Approval required");
      if (row.signed_registration) return { record: row.record, raw: row.signed_registration };
      const pending = await client.query("SELECT application_id FROM sender_applications WHERE signed_registration IS NOT NULL");
      if (pending.rows.length) throw new ConflictException("A prior registration needs confirmation");
      const raw = await this.chain.sign(row.record);
      await client.query("UPDATE sender_applications SET signed_registration = $2 WHERE application_id = $1", [id, raw]);
      await this.audit(client, row.record, principal, "REGISTRATION_PREPARED");
      return { record: row.record, raw };
    });
    if (!raw) return record;

    // Retrying processes may confirm the same hash. Keep the slow network wait
    // outside the pool and apply its outcome exactly once to that prepared hash.
    const result = await this.chain.confirm(raw, record);
    const updated = await this.withTransaction(async (client) => {
      const row = await this.lookup(client, id, principal);
      if (row.record.status === "ACTIVE") return row.record;
      if (row.signed_registration !== raw) throw new ConflictException("Registration attempt changed, retry");
      const next = result.outcome === "confirmed" ? recordTrustedChainRegistration(row.record, {
        transactionHash: result.hash, canonicalSenderId: row.record.canonicalSenderId,
      }) : row.record;
      await client.query("UPDATE sender_applications SET signed_registration = NULL WHERE application_id = $1", [id]);
      await this.save(client, next);
      const actions = { confirmed: "REGISTERED", reverted: "REGISTRATION_REVERTED", replaced: "REGISTRATION_REPLACED" };
      const details = result.outcome === "replaced"
        ? { transactionHash: result.hash, replacementHash: result.replacementHash }
        : { transactionHash: result.hash };
      await this.audit(client, next, principal, actions[result.outcome], details);
      return next;
    });
    if (updated.status === "ACTIVE") return updated;
    if (result.outcome === "replaced") throw new ConflictException("Signer nonce consumed by another transaction, retry");
    throw new ConflictException("Registry rejected the registration transaction");
  }
}
