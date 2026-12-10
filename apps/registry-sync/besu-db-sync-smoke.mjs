/**
 * Read-only check of each operator's committed registry copy in PostgreSQL
 * against Besu: the stored cursor's block hash must be the chain's, and the
 * relational rows must agree with the saved reducer state.
 *
 * Part of the sandbox's "sync-checks" tool (compose.sandbox.yaml); it needs
 * the three sync workers running.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { JsonRpcProvider } from "ethers";
import { postgresPassword } from "../../packages/postgres-password/src/postgres-password.mjs";

const RPC = process.env.BESU_RPC_URL ?? "http://besu-lmt:8545";
const DEPLOYMENT = process.env.BESU_DEPLOYMENT_FILE ?? "/deployment/deployment.json";
const CHAIN = Number(process.env.BESU_EXPECTED_CHAIN_ID ?? "13378");
const NAMES = ["LMT", "Tele2", "Bite"];
// Every sandbox has at least the seed job's two events: the demo sender's
// registration and its aggregator's permission.
const SEEDED_EVENTS = 2;
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function query(sql) {
  return await new Promise((resolve, reject) => {
    const child = spawn("psql", ["-X", "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1"], {
      // From PGPASSWORD_FILE (a mounted secret) or PGPASSWORD.
      env: { ...process.env, PGPASSWORD: postgresPassword(), PGCONNECT_TIMEOUT: "5" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    let errors = "";
    child.stdout.on("data", (bytes) => { output += bytes.toString(); });
    child.stderr.on("data", (bytes) => { errors += bytes.toString(); });
    child.on("error", reject);
    child.on("close", (status) => {
      if (status !== 0) reject(new Error(`psql returned ${status}: ${errors.slice(0, 900)}`));
      else resolve(output.trim());
    });
    child.stdin.end(sql + "\n");
  });
}

async function observedRows() {
  const raw = await query(`
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'operatorId', d.operator_id,
        'chainId', c.chain_id,
        'registryAddress', c.registry_address,
        'lastScannedBlock', c.last_scanned_block,
        'lastScannedBlockHash', c.last_scanned_block_hash,
        'syncEpoch', floor(extract(epoch FROM c.last_synced_at))::bigint,
        'eventCount', (SELECT count(*) FROM operator_ingested_logs l
                       WHERE l.operator_id = d.operator_id),
        'revokedCount', (SELECT count(*) FROM operator_registry r
                         WHERE r.operator_id = d.operator_id AND r.status = 'REVOKED'),
        'snapshotRows', (SELECT count(*) FROM operator_registry r
                         WHERE r.operator_id = d.operator_id),
        'jsonRows', (SELECT count(*) FROM jsonb_object_keys(s.registrations_by_key))
      ) ORDER BY d.operator_id), '[]'::jsonb)
    FROM operator_directory d
    LEFT JOIN operator_scan_cursors c USING (operator_id)
    LEFT JOIN operator_sync_states s USING (operator_id);
  `);
  return JSON.parse(raw);
}

async function main() {
  const deployment = JSON.parse(await readFile(DEPLOYMENT, "utf8"));
  assert.equal(deployment.chainId, CHAIN);
  const provider = new JsonRpcProvider(RPC);
  assert.equal(Number((await provider.getNetwork()).chainId), CHAIN);
  const until = Date.now() + 180_000;
  let rows = [];
  while (Date.now() < until) {
    rows = await observedRows();
    const ready = rows.filter((x) =>
      NAMES.includes(x.operatorId) && x.chainId === CHAIN &&
      x.registryAddress?.toLowerCase() === deployment.contractAddress.toLowerCase() &&
      x.lastScannedBlock > deployment.deploymentBlockNumber &&
      x.eventCount >= SEEDED_EVENTS && x.snapshotRows === x.jsonRows &&
      x.lastScannedBlockHash && x.syncEpoch > 0
    );
    if (ready.length === NAMES.length) break;
    console.log("Waiting for 3 independent PostgreSQL operator projections...");
    await sleep(4000);
  }

  for (const name of NAMES) {
    const state = rows.find((s) => s.operatorId === name);
    assert.ok(state && state.eventCount >= SEEDED_EVENTS,
      `Operator ${name} is missing live SenderRegistry events in PostgreSQL`);
    assert.equal(state.chainId, CHAIN);
    assert.equal(state.registryAddress.toLowerCase(), deployment.contractAddress.toLowerCase());
    assert.ok(state.lastScannedBlock > deployment.deploymentBlockNumber);
    assert.equal(state.snapshotRows, state.jsonRows, "Relational rows differ from persisted JSON projection");
    const chainBlock = await provider.getBlock(state.lastScannedBlock);
    assert.equal(chainBlock?.hash?.toLowerCase(), state.lastScannedBlockHash,
      `Persisted ${name} cursor hash does not match Besu`);
    console.log(`  ${name}: committed block ${state.lastScannedBlock}, ${state.eventCount} events, ${state.snapshotRows} senders, ${state.revokedCount} revoked`);
  }
  assert.equal(new Set(NAMES.map((name) => rows.find((r) => r.operatorId === name).operatorId)).size, 3);
  console.log("PASS: real Besu events and verified cursors persisted atomically for 3 operator snapshots.");
}

main().catch((error) => {
  console.error("FAIL: Besu → PostgreSQL sync check:", error?.message ?? error);
  process.exitCode = 1;
});
