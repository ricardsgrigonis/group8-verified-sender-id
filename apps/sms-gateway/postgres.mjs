/**
 * Read-only PostgreSQL adapter for simulated SMS decisions.
 *
 * The API intentionally does not import ethers or contact the chain.
 * A PostgreSQL CLI is bundled in the M1 worker image; this avoids changing
 * the already validated workspace lockfile during this integration slice.
 * A pooled driver should replace process-per-request SQL for production.
 */
import { spawn } from "node:child_process";
import { postgresPassword } from "../../packages/postgres-password/src/postgres-password.mjs";
import { OPERATOR_IDS } from "../../packages/sms-gateway-core/src/gateway.mjs";

const SNAPSHOT_SQL = (operator) => `
  SELECT jsonb_build_object(
    'operatorId', c.operator_id,
    'blockNumber', c.last_scanned_block,
    'syncedAtEpochSeconds', floor(extract(epoch FROM c.last_synced_at))::bigint,
    'registrations', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'canonicalSenderId', r.canonical_sender_id,
        'organisationId', r.organisation_id,
        'status', r.status,
        'validUntilEpochSeconds', floor(extract(epoch FROM r.valid_until))::bigint,
        'authorisedAggregatorIds', COALESCE((
          SELECT jsonb_agg(a.aggregator_id ORDER BY a.aggregator_id)
          FROM operator_authorised_aggregators a
          WHERE a.operator_id = r.operator_id AND a.sender_id_key = r.sender_id_key
        ), '[]'::jsonb)
      ) ORDER BY r.canonical_sender_id)
      FROM operator_registry r
      WHERE r.operator_id = c.operator_id
    ), '[]'::jsonb),
    'clientGrants', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'canonicalSenderId', r.canonical_sender_id,
        'organisationId', g.organisation_id,
        'aggregatorId', g.aggregator_id,
        'clientAccountId', g.client_account_id::text,
        'active', true
      ) ORDER BY g.client_account_id, r.canonical_sender_id)
      FROM client_sender_grants g
      JOIN client_accounts account
        ON account.client_account_id = g.client_account_id
       AND account.aggregator_id = g.aggregator_id
       AND account.organisation_id = g.organisation_id
      JOIN operator_registry r
        ON r.sender_id_key = g.sender_id_key
       AND r.operator_id = c.operator_id
      WHERE g.active = true AND account.active = true
    ), '[]'::jsonb)
  )
  FROM operator_scan_cursors c
  WHERE c.operator_id = '${operator}'
    AND c.last_scanned_block >= 0
    AND c.last_synced_at IS NOT NULL;
`;

export function runPsql(sql, { timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("psql", ["-X", "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1"], {
      // From PGPASSWORD_FILE (a mounted secret) or PGPASSWORD. A missing
      // password rejects this promise, so the caller fails closed.
      env: { ...process.env, PGPASSWORD: postgresPassword(), PGCONNECT_TIMEOUT: "3" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const done = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done(new Error("PostgreSQL read timed out"));
    }, timeoutMs);
    child.on("error", (e) => done(e));
    child.stdout.on("data", (data) => {
      stdout += data.toString("utf8");
      if (stdout.length > 1024 * 1024) {
        child.kill("SIGKILL");
        done(new Error("Operator snapshot exceeded size limit"));
      }
    });
    child.stderr.on("data", (data) => {
      stderr += data.toString("utf8");
      if (stderr.length > 4096) {
        child.kill("SIGKILL");
        done(new Error("PostgreSQL error output exceeded limit"));
      }
    });
    child.on("close", (code) => {
      if (code === 0) done(null, stdout.trim());
      else done(new Error(`PostgreSQL read failed (exit ${code})`));
    });
    child.stdin.end(sql + "\n");
  });
}

export async function loadOperatorSnapshot(operatorId) {
  if (!OPERATOR_IDS.includes(operatorId)) {
    throw new Error("Unrecognised operator");
  }
  // This string is interpolated only after the fixed enumerated allowlist
  // check; no caller-provided arbitrary string can reach SQL.
  const output = await runPsql(SNAPSHOT_SQL(operatorId));
  if (!output || output === "null") return null;
  const snapshot = JSON.parse(output);
  if (snapshot.operatorId !== operatorId ||
      !Number.isSafeInteger(snapshot.blockNumber) ||
      !Number.isSafeInteger(snapshot.syncedAtEpochSeconds) ||
      !Array.isArray(snapshot.registrations) ||
      !Array.isArray(snapshot.clientGrants)) {
    throw new Error("Operator snapshot schema mismatch");
  }
  return snapshot;
}
