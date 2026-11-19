import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { ApplicationService } from "../dist/application.service.js";

// Commit only once PostgreSQL confirms the reviewer is waiting for our row lock.
// This makes the ordering deterministic across local and CI workers.
async function commitWhenReviewerIsWaiting(holder, reviewerPid) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const result = await holder.query(
      "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS waiting", [reviewerPid],
    );
    if (result.rows[0].waiting) {
      await holder.query("COMMIT");
      return;
    }
    await delay(25);
  }
  throw new Error("The review did not wait for the in-flight appeal");
}

test("a queued independent review sees the committed appeal and records its outcome", async () => {
  // The single-connection pool gives the reviewer a known backend PID.
  const options = { statement_timeout: 10000, connectionTimeoutMillis: 5000 };
  const pool = new pg.Pool({ ...options, max: 1 });
  const holder = new pg.Client(options);
  const applicant = { id: "applicant-a", role: "applicant", organisation: "demo-a" };
  const first = { id: "reviewer-a", role: "reviewer" };
  const independent = { id: "reviewer-b", role: "reviewer" };
  const service = new ApplicationService(pool, { reserved: async () => false });
  try {
    await holder.connect();
    const { id } = await service.submit({ senderId: "T" + randomUUID().slice(0, 8) }, applicant);
    await service.decide(id, { decision: "REJECT", reason: "Initial synthetic decision" }, first);
    const { rows: [reviewer] } = await pool.query("SELECT pg_backend_pid() AS pid");

    // Stage the same parent/child rows written by appeal submission, leaving
    // the transaction open while an independent reviewer starts a decision.
    await holder.query("BEGIN");
    await holder.query("UPDATE sender_applications SET status = 'APPEALED' WHERE application_id = $1", [id]);
    const appealId = randomUUID();
    await holder.query(`
      INSERT INTO sender_application_appeals (appeal_id, application_id, explanation, original_reviewer_id)
      VALUES ($1, $2, $3, $4)
    `, [appealId, id, "Synthetic appeal evidence", first.id]);

    const [decision] = await Promise.all([
      service.decide(id, { decision: "REJECT", reason: "Independent synthetic review" }, independent),
      commitWhenReviewerIsWaiting(holder, reviewer.pid),
    ]);
    assert.equal(decision.appeal.id, appealId);
    assert.equal(decision.appeal.decidedBy, independent.id);
    assert.equal(decision.appeal.outcome, "UPHELD");
    const { application, history } = await service.get(id, applicant);
    assert.deepEqual(application.appeal, decision.appeal);
    assert.deepEqual(history.at(-1).record.appeal, decision.appeal);
  } finally {
    // Disconnecting releases any uncommitted fixture transaction on failure.
    await holder.end();
    await pool.end();
  }
});
