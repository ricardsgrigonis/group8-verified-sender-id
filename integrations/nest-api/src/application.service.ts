import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { keccak256, toUtf8Bytes } from "ethers";
import type { PoolClient } from "pg";
import { SnapshotService } from "./snapshot.service.js";
import { ApplicationChain } from "./application-chain.js";
import { mockKyb, type Principal } from "./application-identity.js";
import {
  appealRejection, assessSenderName, canonicalizeSenderId, decideApplication,
  recordMockKyb, recordTrustedChainRegistration, submitApplication,
  type ApplicationRecord,
} from "./application-workflow.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
  FOR UPDATE OF a
`;
type Body = Record<string, unknown>;

function workflow<T>(operation: () => T, invalidInput = false): T {
  try {
    return operation();
  } catch (error) {
    const message = (error as Error).message;
    throw invalidInput ? new BadRequestException(message) : new ConflictException(message);
  }
}

@Injectable()
export class ApplicationService {
  constructor(private readonly db: SnapshotService, private readonly chain: ApplicationChain) {}

  private async transaction<T>(client: PoolClient, work: () => Promise<T>): Promise<T> {
    await client.query("BEGIN");
    try {
      const result = await work();
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }

  private async withClient<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.db.connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  }

  private async lookup(client: PoolClient, id: string, principal: Principal): Promise<Stored> {
    if (!uuid.test(id)) throw new BadRequestException("Invalid application ID");
    const { rows: [row] } = await client.query<Stored>(
      loadApplication, [id],
    );
    if (!row || (principal.role === "applicant" && row.applicant_id !== principal.id)) {
      throw new NotFoundException("Application not found");
    }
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
    const canonical = workflow(() => canonicalizeSenderId(body.senderId), true);
    const reserved = await this.chain.reserved(canonical);
    return this.withClient((client) => this.transaction(client, async () => {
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
    }));
  }

  async get(id: string, principal: Principal) {
    return this.withClient((client) => this.transaction(client, async () => {
      const { record } = await this.lookup(client, id, principal);
      const history = await client.query(
        "SELECT sequence, actor_id, action, recorded_at, record, details FROM sender_application_audit WHERE application_id = $1 ORDER BY sequence",
        [id],
      );
      return { application: record, history: history.rows };
    }));
  }

  private async update(
    id: string, principal: Principal, action: string,
    change: (row: Stored, client: PoolClient) => Promise<{ record: ApplicationRecord; details?: object }>,
  ): Promise<ApplicationRecord> {
    return this.withClient((client) => this.transaction(client, async () => {
      const { record, details } = await change(await this.lookup(client, id, principal), client);
      await this.save(client, record);
      await this.audit(client, record, principal, action, details);
      return record;
    }));
  }

  verify(id: string, body: Body, principal: Principal) {
    return this.update(id, principal, "MOCK_KYB_CHECKED", async ({ record, applicant_id }) => {
      const applicantOrganisation = applicant_id === "applicant-a" ? "demo-a" : "demo-b";
      const details = mockKyb(applicant_id, applicantOrganisation, body.evidenceRef);
      return { record: workflow(() => recordMockKyb(record, details)), details };
    });
  }

  decide(id: string, body: Body, principal: Principal) {
    if ((body.decision !== "APPROVE" && body.decision !== "REJECT") ||
        typeof body.reason !== "string" || !body.reason.trim() || body.reason.length > 500) {
      throw new BadRequestException("A decision and reason of up to 500 characters are required");
    }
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
      const next = workflow(() => decideApplication(refreshed, {
        reviewerId: principal.id, decision, reason: body.reason, rightsEvidenceReviewed,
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
    if (typeof body.explanation !== "string" || !body.explanation.trim() || body.explanation.length > 500) {
      throw new BadRequestException("An appeal explanation of up to 500 characters is required");
    }
    return this.update(id, principal, "APPEAL_SUBMITTED", async ({ record }, client) => {
      const next = workflow(() => appealRejection(record, { id: randomUUID(), explanation: body.explanation }));
      const appeal = next.appeal!;
      await client.query(`
        INSERT INTO sender_application_appeals (appeal_id, application_id, explanation, original_reviewer_id)
        VALUES ($1,$2,$3,$4)
      `, [appeal.id, id, appeal.explanation, appeal.originalReviewerId]);
      return { record: next };
    });
  }

  async register(id: string, principal: Principal): Promise<ApplicationRecord> {
    return this.withClient(async (client) => {
      // Keep nonce allocation and reconciliation serialized across API replicas.
      const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(13378, 2) AS locked");
      if (!lock.rows[0]?.locked) throw new ConflictException("Registration in progress, retry later");
      try {
        const { record, raw } = await this.transaction(client, async () => {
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
        const result = await this.chain.confirm(raw, record);
        const updated = await this.transaction(client, async () => {
          const next = result.reverted ? record : recordTrustedChainRegistration(record, {
            transactionHash: result.hash, canonicalSenderId: record.canonicalSenderId,
          });
          await client.query("UPDATE sender_applications SET signed_registration = NULL WHERE application_id = $1", [id]);
          await this.save(client, next);
          await this.audit(client, next, principal, result.reverted ? "REGISTRATION_REVERTED" : "REGISTERED", {
            transactionHash: result.hash,
          });
          return next;
        });
        if (result.reverted) throw new ConflictException("Registry rejected the registration transaction");
        return updated;
      } finally {
        await client.query("SELECT pg_advisory_unlock(13378, 2)");
      }
    });
  }
}
