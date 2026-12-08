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

/**
 * A signed but unconfirmed verifier transaction holds the next nonce until its
 * outcome is recorded, so no other may be signed meanwhile.
 */
export async function requireNoUnconfirmedVerifierTransaction(client: PoolClient): Promise<void> {
  const registration = await client.query("SELECT 1 FROM sender_applications WHERE signed_registration IS NOT NULL");
  if (registration.rows.length) throw new ConflictException("A prior registration needs confirmation");
  const change = await client.query("SELECT 1 FROM sender_aggregator_changes WHERE outcome IS NULL");
  if (change.rows.length) throw new ConflictException("A prior aggregator change needs confirmation");
}
