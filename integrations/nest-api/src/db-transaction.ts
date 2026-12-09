import { ConflictException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { SnapshotService } from "./snapshot.service.js";

export async function withTransaction<T>(db: SnapshotService, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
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

/**
 * Registrations and aggregator authorisations are signed with the same
 * verifier key. Each takes this lock before choosing a nonce; PostgreSQL
 * releases it on commit, rollback or disconnect.
 */
export async function lockVerifierNonce(client: PoolClient, busy: string): Promise<void> {
  const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock(13378, 2) AS locked");
  if (!lock.rows[0]?.locked) throw new ConflictException(busy);
}

export type UnconfirmedAggregatorChange = {
  change_id: string; application_id: string; sender_id: string; aggregator_id: string; aggregator_name: string;
  authorised: boolean; signed_transaction: string;
};

/** The aggregator change whose outcome is not recorded yet; there is at most one. */
export async function unconfirmedAggregatorChange(client: PoolClient): Promise<UnconfirmedAggregatorChange | null> {
  const { rows: [change] } = await client.query<UnconfirmedAggregatorChange>(`
    SELECT c.change_id, c.application_id, c.aggregator_id, c.authorised, c.signed_transaction,
      a.canonical_sender_id AS sender_id, d.display_name AS aggregator_name
    FROM sender_aggregator_changes c
    JOIN sender_applications a USING (application_id)
    JOIN aggregator_directory d USING (aggregator_id)
    WHERE c.outcome IS NULL
  `);
  return change ?? null;
}

// A waiting transaction blocks every registration and aggregator change, and
// only repeating it clears it. The 409 therefore says which one it is, so any
// verifier can open that application and repeat it.
function waiting(message: string, pending: Record<string, unknown>): ConflictException {
  return new ConflictException({ statusCode: 409, error: "Conflict", message, pending });
}

export function aggregatorChangeConflict(change: UnconfirmedAggregatorChange): ConflictException {
  return waiting(
    `A prior aggregator change needs confirmation: ${change.authorised ? "allow" : "withdraw"} ` +
    `"${change.aggregator_name}" for ${change.sender_id} (application ${change.application_id}). ` +
    "Repeat that change on its application to complete it.",
    {
      kind: "AGGREGATOR_CHANGE", applicationId: change.application_id, senderId: change.sender_id,
      aggregatorId: change.aggregator_id, authorised: change.authorised,
    },
  );
}

/**
 * A signed but unconfirmed verifier transaction holds the next nonce until its
 * outcome is recorded, so no other may be signed meanwhile.
 */
export async function requireNoUnconfirmedVerifierTransaction(client: PoolClient): Promise<void> {
  const { rows: [registration] } = await client.query<{ application_id: string; sender_id: string }>(
    "SELECT application_id, canonical_sender_id AS sender_id FROM sender_applications WHERE signed_registration IS NOT NULL",
  );
  if (registration) {
    throw waiting(
      `A prior registration needs confirmation: ${registration.sender_id} (application ${registration.application_id}). ` +
      "Repeat that registration to complete it.",
      { kind: "REGISTRATION", applicationId: registration.application_id, senderId: registration.sender_id },
    );
  }
  const change = await unconfirmedAggregatorChange(client);
  if (change) throw aggregatorChangeConflict(change);
}
