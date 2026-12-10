import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Transaction } from "ethers";
import type { PoolClient } from "pg";
import { requireReviewText, requireUuid, type ApplicationRecord } from "@trusted-sender/application-review";
import { ApplicationChain } from "./application-chain.js";
import type { Principal } from "./application-identity.js";
import { applyRule, loadApplication } from "./application.service.js";
import {
  aggregatorChangeConflict, lockVerifierNonce, requireNoUnconfirmedVerifierTransaction, unconfirmedAggregatorChange,
  withTransaction,
} from "./db-transaction.js";
import { SnapshotService } from "./snapshot.service.js";

type Body = Record<string, unknown>;
type Aggregator = { id: string; displayName: string };
const AGGREGATOR_ID = /^0x[0-9a-fA-F]{64}$/;

/**
 * Which SMS companies (aggregators) may send with an active name. The verifier
 * changes it on the registry with setAggregatorAuthorization; each operator's
 * sync worker then copies the change into its own registry copy.
 *
 * The chain is the source of truth for the current state. PostgreSQL keeps the
 * signed transaction until its outcome is known (same two steps as
 * registration) and the application's audit history.
 */
@Injectable()
export class AggregatorService {
  constructor(private readonly db: SnapshotService, private readonly chain: ApplicationChain) {}

  private async directory(client: PoolClient): Promise<Aggregator[]> {
    const { rows } = await client.query<{ id: string; display_name: string }>(
      "SELECT aggregator_id AS id, display_name FROM aggregator_directory ORDER BY display_name",
    );
    return rows.map((row) => ({ id: row.id, displayName: row.display_name }));
  }

  // Reviewers only (checked by the controller), so no applicant filter.
  // A change locks the application until its transaction ends; reading the
  // states must not, or every open panel's refresh would wait behind a change
  // that is talking to the chain.
  private async lookup(client: PoolClient, id: string, lock: "lock" | "read"): Promise<ApplicationRecord> {
    // Lower case, as PostgreSQL returns it: record.id is compared with stored IDs.
    const applicationId = applyRule(BadRequestException, () => requireUuid(id, "Application ID"));
    if (lock === "lock") {
      await client.query("SELECT application_id FROM sender_applications WHERE application_id = $1 FOR UPDATE", [applicationId]);
    }
    const { rows: [row] } = await client.query<{ record: ApplicationRecord }>(loadApplication, [applicationId]);
    if (!row) throw new NotFoundException("Application not found");
    if (row.record.status !== "ACTIVE") throw new ConflictException("Sender ID is not active on the registry");
    return row.record;
  }

  private async audit(
    client: PoolClient, record: ApplicationRecord, actor: Principal, action: string, details: object,
  ): Promise<void> {
    await client.query(
      "INSERT INTO sender_application_audit (application_id, actor_id, action, record, details) VALUES ($1,$2,$3,$4,$5)",
      [record.id, actor.id, action, record, details],
    );
  }

  list() {
    return withTransaction(this.db, (client) => this.directory(client));
  }

  /** Each aggregator's state for this name, as the registry has it now. */
  async states(id: string) {
    const { record, aggregators, pending } = await withTransaction(this.db, async (client) => {
      const record = await this.lookup(client, id, "read");
      return {
        record,
        aggregators: await this.directory(client),
        pending: (await client.query<{ aggregator_id: string; authorised: boolean; transaction_hash: string }>(
          "SELECT aggregator_id, authorised, transaction_hash FROM sender_aggregator_changes WHERE application_id = $1 AND outcome IS NULL",
          [record.id],
        )).rows,
      };
    });
    return {
      aggregators: await Promise.all(aggregators.map(async (aggregator) => {
        const change = pending.find((row) => row.aggregator_id === aggregator.id);
        return {
          ...aggregator,
          authorised: await this.chain.aggregatorAuthorised(record.canonicalSenderId, aggregator.id),
          pending: change ? { authorised: change.authorised, transactionHash: change.transaction_hash } : null,
        };
      })),
    };
  }

  async change(id: string, aggregatorId: string, body: Body, principal: Principal) {
    if (!AGGREGATOR_ID.test(aggregatorId)) throw new BadRequestException("Invalid aggregator ID");
    if (typeof body.authorised !== "boolean") throw new BadRequestException("authorised must be true or false");
    const aggregator = aggregatorId.toLowerCase();
    const authorised = body.authorised;
    const reason = applyRule(BadRequestException, () => requireReviewText(body.reason, "Reason"));

    const prepared = await withTransaction(this.db, async (client) => {
      await lockVerifierNonce(client, "Another chain change is in progress, retry later");
      const record = await this.lookup(client, id, "lock");
      const known = (await this.directory(client)).find((entry) => entry.id.toLowerCase() === aggregator);
      if (!known) throw new BadRequestException("Unknown aggregator");

      const pending = await unconfirmedAggregatorChange(client);
      if (pending) {
        // A retry of the same change completes it; anything else must wait for it.
        if (pending.application_id === record.id && pending.aggregator_id === known.id && pending.authorised === authorised) {
          return { record, known, changeId: pending.change_id, raw: pending.signed_transaction };
        }
        throw aggregatorChangeConflict(pending);
      }
      await requireNoUnconfirmedVerifierTransaction(client);
      // The registry answers "not allowed" for every aggregator of an expired
      // or revoked name, while PostgreSQL still has the application as ACTIVE.
      // Refuse such a name first: otherwise withdrawing would be reported as
      // already done while allowing is refused.
      if (!await this.chain.senderActive(record.canonicalSenderId)) {
        throw new ConflictException("Sender ID is not active on the registry");
      }
      if (await this.chain.aggregatorAuthorised(record.canonicalSenderId, known.id) === authorised) {
        return { record, known, changeId: null, raw: null };
      }

      const raw = await this.chain.signAuthorisation(record.canonicalSenderId, known.id, authorised);
      const changeId = randomUUID();
      await client.query(`
        INSERT INTO sender_aggregator_changes
          (change_id, application_id, aggregator_id, authorised, reason, requested_by, signed_transaction, transaction_hash)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      `, [changeId, record.id, known.id, authorised, reason, principal.id, raw, Transaction.from(raw).hash]);
      await this.audit(client, record, principal, "AGGREGATOR_CHANGE_PREPARED", {
        aggregatorId: known.id, aggregatorName: known.displayName, authorised, reason,
      });
      return { record, known, changeId, raw };
    });
    const { record, known } = prepared;
    // Already in the requested state on the registry: nothing to sign.
    if (!prepared.raw || !prepared.changeId) {
      return { aggregatorId: known.id, authorised, transactionHash: null, changed: false };
    }
    const { raw, changeId } = prepared;

    // Keep the slow network wait outside the pool, as registration does.
    const result = await this.chain.confirmAuthorisation(raw, record.canonicalSenderId, known.id, authorised);
    const outcome = await withTransaction(this.db, async (client) => {
      const { rows: [row] } = await client.query<{
        outcome: string | null; transaction_hash: string; reason: string; requested_by: string;
      }>(
        "SELECT outcome, transaction_hash, reason, requested_by FROM sender_aggregator_changes WHERE change_id = $1 FOR UPDATE",
        [changeId],
      );
      // Another request recorded this change's outcome first.
      if (row.outcome) return row.outcome;
      const recorded = { confirmed: "CONFIRMED", reverted: "REVERTED", replaced: "REPLACED" }[result.outcome];
      await client.query(`
        UPDATE sender_aggregator_changes
        SET outcome = $2, signed_transaction = NULL, decided_at = clock_timestamp()
        WHERE change_id = $1
      `, [changeId, recorded]);
      const actions = {
        confirmed: authorised ? "AGGREGATOR_AUTHORISED" : "AGGREGATOR_UNAUTHORISED",
        reverted: "AGGREGATOR_CHANGE_REVERTED",
        replaced: "AGGREGATOR_CHANGE_REPLACED",
      };
      // A retry by another reviewer completes the first reviewer's change. The
      // entry's actor is the one whose request recorded the outcome, so the
      // details name both: who decided (and gave the reason) and who confirmed.
      await this.audit(client, record, principal, actions[result.outcome], {
        aggregatorId: known.id, aggregatorName: known.displayName, authorised, reason: row.reason,
        requestedBy: row.requested_by, confirmedBy: principal.id,
        transactionHash: result.hash,
        ...(result.outcome === "replaced" ? { replacementHash: result.replacementHash } : {}),
      });
      return recorded;
    });
    if (outcome === "CONFIRMED") {
      return { aggregatorId: known.id, authorised, transactionHash: result.hash, changed: true };
    }
    if (outcome === "REPLACED") throw new ConflictException("Signer nonce consumed by another transaction, retry");
    throw new ConflictException("Registry rejected the authorisation transaction");
  }
}
