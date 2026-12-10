/**
 * M1 Besu -> PostgreSQL operator synchronizer.
 *
 * - Real chain ID, bytecode, log origin and block hash checks.
 * - Per-operator contiguous scan cursors (not one global cursor).
 * - Pure snapshot reducer reuses the independently tested M1 rules.
 * - PostgreSQL applies events, snapshot rows and cursor in ONE transaction.
 * - Restart resumes from the last committed block and rejects divergent history.
 *
 * Its only npm dependency is ethers, declared in this folder's package.json.
 * The container also carries the psql CLI, used to reach PostgreSQL.
 */
import { headNotifications } from "./head-notifications.mjs";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { Interface, JsonRpcProvider, keccak256, toUtf8Bytes } from "ethers";
import { postgresPassword } from "../../packages/postgres-password/src/postgres-password.mjs";
import { SENDER_REGISTRY_ABI } from "../../packages/registry-abi/src/sender-registry.mjs";
import {
  applyRegistryScan, emptyOperatorState,
} from "../../packages/sms-policy/src/snapshot.mts";

const OPERATORS = new Set(["LMT", "Tele2", "Bite"]);
const EVENT_NAMES = new Set([
  "SenderRegistered", "AggregatorAuthorizationUpdated", "SenderRevoked",
]);
const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const OPERATOR = process.env.OPERATOR_ID;
const RPC = process.env.BESU_RPC_URL ?? "http://besu-lmt:8545";
const WS_URL = process.env.BESU_WS_URL;
const CHAIN = Number(process.env.BESU_EXPECTED_CHAIN_ID ?? "13378");
const DEPLOYMENT = process.env.BESU_DEPLOYMENT_FILE ?? "/deployment/deployment.json";
const BATCH_BLOCKS = Number(process.env.SYNC_BATCH_SIZE ?? "500");
const INTERVAL_MS = Number(process.env.SYNC_POLL_MS ?? "3000");
const ONCE = process.env.SYNC_ONCE === "1";

function check(condition, message) {
  if (!condition) throw new Error(message);
}

let databasePassword;

function configCheck() {
  if (WS_URL) {
    check(["ws:", "wss:"].includes(new URL(WS_URL).protocol), "BESU_WS_URL must use ws or wss");
  }
  check(OPERATORS.has(OPERATOR), "OPERATOR_ID must be LMT, Tele2 or Bite");
  check(Number.isSafeInteger(CHAIN) && CHAIN > 0, "Invalid expected chain ID");
  check(Number.isSafeInteger(BATCH_BLOCKS) && BATCH_BLOCKS > 0 && BATCH_BLOCKS <= 2000,
    "SYNC_BATCH_SIZE must be from 1 to 2000");
  check(Number.isSafeInteger(INTERVAL_MS) && INTERVAL_MS >= 1000,
    "SYNC_POLL_MS must be >= 1000");
  for (const key of ["PGHOST", "PGUSER", "PGDATABASE"]) {
    check(process.env[key], `Missing PostgreSQL configuration: ${key}`);
  }
  // From PGPASSWORD_FILE (a mounted secret) or PGPASSWORD; fails here if neither.
  databasePassword = postgresPassword();
}

function hex32(value, label) {
  check(typeof value === "string" && HEX32.test(value), `Bad ${label}`);
  return value.toLowerCase();
}

function verifyLog(log, iface) {
  const parsed = iface.parseLog(log);
  if (!parsed || !EVENT_NAMES.has(parsed.name)) return null;
  const base = {
    blockNumber: log.blockNumber,
    logIndex: log.index,
    blockHash: hex32(log.blockHash, "block hash"),
    senderIdKey: hex32(String(parsed.args.senderIdKey), "Sender ID key"),
  };
  if (parsed.name === "SenderRegistered") {
    const canonicalSenderId = String(parsed.args.canonicalSenderId);
    check(keccak256(toUtf8Bytes(canonicalSenderId)).toLowerCase() === base.senderIdKey,
      "Canonical Sender ID does not match event key");
    return { ...base, kind: parsed.name, canonicalSenderId,
      organisationId: hex32(String(parsed.args.organisationId), "organisation ID"),
      validUntilEpochSeconds: Number(parsed.args.validUntil) };
  }
  if (parsed.name === "AggregatorAuthorizationUpdated") {
    return { ...base, kind: parsed.name,
      aggregatorId: hex32(String(parsed.args.aggregatorId), "aggregator ID"),
      authorised: Boolean(parsed.args.authorised) };
  }
  return { ...base, kind: "SenderRevoked" };
}

/**
 * Pass JSON as hex-encoded UTF-8 (restricted [0-9a-f] only). Nothing coming
 * from Besu or the caller is interpolated as SQL syntax. The database function
 * itself is atomic and serializes writers for one operator.
 */
function sqlJson(value) {
  return `convert_from(decode('${Buffer.from(JSON.stringify(value)).toString("hex")}', 'hex'), 'UTF8')::jsonb`;
}

async function psql(query) {
  return await new Promise((resolveResult, reject) => {
    const child = spawn("psql", ["-X", "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1"], {
      env: { ...process.env, PGPASSWORD: databasePassword, PGCONNECT_TIMEOUT: "5" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const limit = 8 * 1024 * 1024;
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    const append = (which, chunk) => {
      if (which === "out") stdout += chunk.toString("utf8");
      else stderr += chunk.toString("utf8");
      if (stdout.length + stderr.length > limit) child.kill("SIGKILL");
    };
    child.stdout.on("data", (chunk) => append("out", chunk));
    child.stderr.on("data", (chunk) => append("err", chunk));
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`PostgreSQL psql failed (${code}): ${stderr.trim().slice(0, 1400)}`));
      else resolveResult(stdout.trim());
    });
    child.stdin.end(query + "\n");
  });
}

async function loadState(registryAddress) {
  const raw = await psql(`SELECT get_operator_registry_sync_state(${sqlJson(OPERATOR)} #>> '{}');`);
  if (!raw || raw === "null") return emptyOperatorState(OPERATOR, CHAIN, registryAddress);
  const state = JSON.parse(raw);
  check(state.operatorId === OPERATOR && state.chainId === CHAIN &&
    state.registryAddress.toLowerCase() === registryAddress.toLowerCase(),
    "Persisted operator snapshot belongs to another chain, operator or contract");
  check(Number.isSafeInteger(state.lastScannedBlock) && state.lastScannedBlock >= -1,
    "Invalid saved operator block cursor");
  return state;
}

async function scanOne(provider, iface, registryAddress, state, targetBlock = null) {
  const fromBlock = state.lastScannedBlock + 1;
  const height = targetBlock === null ? await provider.getBlockNumber() : targetBlock;
  if (fromBlock > height) return null;

  if (state.lastScannedBlock >= 0) {
    const previous = await provider.getBlock(state.lastScannedBlock);
    check(previous?.hash?.toLowerCase() === state.lastScannedBlockHash,
      "Persisted scan tip hash differs from live Besu chain; refusing to advance");
  }

  const toBlock = Math.min(height, fromBlock + BATCH_BLOCKS - 1);
  const tip = await provider.getBlock(toBlock);
  check(tip?.hash && HEX32.test(tip.hash), "Besu did not return a valid scan tip");

  const logs = await provider.getLogs({
    address: registryAddress, fromBlock, toBlock,
  });
  const knownHashes = new Map([[toBlock, tip.hash.toLowerCase()]]);
  const events = [];
  for (const log of logs) {
    check(log.removed === false, "Removed/forked chain event");
    check(log.address.toLowerCase() === registryAddress.toLowerCase(), "Wrong registry event source");
    check(log.blockNumber >= fromBlock && log.blockNumber <= toBlock,
      "RPC returned a registry event outside the requested range");
    let expectedHash = knownHashes.get(log.blockNumber);
    if (!expectedHash) {
      const block = await provider.getBlock(log.blockNumber);
      check(block?.hash && HEX32.test(block.hash), "Missing block for registry log");
      expectedHash = block.hash.toLowerCase();
      knownHashes.set(log.blockNumber, expectedHash);
    }
    check(log.blockHash.toLowerCase() === expectedHash, "Registry event block hash changed");
    const event = verifyLog(log, iface);
    if (event) events.push(event);
  }

  const syncedAtEpochSeconds = Math.max(
    Math.floor(Date.now() / 1000), state.syncedAtEpochSeconds,
  );
  const batch = {
    chainId: CHAIN, registryAddress,
    fromBlock, toBlock,
    previousBlockHash: state.lastScannedBlockHash,
    toBlockHash: tip.hash.toLowerCase(),
    syncedAtEpochSeconds, events,
  };
  const updated = applyRegistryScan(state, batch);
  const result = await psql(
    `SELECT apply_operator_registry_scan(${sqlJson({
      operatorId: OPERATOR, ...batch, state: updated,
    })});`,
  );
  check(result === String(toBlock), `Unexpected committed cursor: ${result}`);
  console.log(`[${OPERATOR}] committed blocks ${fromBlock}..${toBlock}, ${events.length} registry events`);
  return updated;
}

async function main() {
  configCheck();
  const deployment = JSON.parse(await readFile(DEPLOYMENT, "utf8"));
  check(deployment.chainId === CHAIN && ADDR.test(deployment.contractAddress),
    "Deployment record is invalid or for a different chain");
  const provider = new JsonRpcProvider(RPC, undefined, { cacheTimeout: -1 });
  check(Number((await provider.getNetwork()).chainId) === CHAIN, "Wrong Besu chain");
  check(await provider.getCode(deployment.contractAddress) !== "0x",
    "Deployed SenderRegistry bytecode not found");
  const iface = new Interface(SENDER_REGISTRY_ABI);
  const registryAddress = deployment.contractAddress.toLowerCase();

  console.log(`[${OPERATOR}] starting Besu → PostgreSQL sync: chain ${CHAIN}, contract ${registryAddress}`);
  let state = await loadState(registryAddress);
  // One-shot mode catches up to a fixed starting head. If it only processed
  // one 500-block batch, a long-running chain could never pass the smoke test.
  const fixedTarget = ONCE ? await provider.getBlockNumber() : null;
  let stopped = false;
  const heads = headNotifications(ONCE ? undefined : WS_URL, {
    report: (message) => console.log(`[${OPERATOR}] ${message}`),
  });
  const stop = () => { stopped = true; heads.close(); };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    while (!stopped && (fixedTarget === null || state.lastScannedBlock < fixedTarget)) {
      const next = await scanOne(provider, iface, registryAddress, state, fixedTarget);
      if (next) state = next;
      // Drain outstanding batches before waiting on a head or the HTTP timer.
      if (!ONCE && !stopped && !next) await heads.wait(INTERVAL_MS);
    }
  } finally {
    heads.close();
    provider.destroy();
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
  console.log(`[${OPERATOR}] stopped at committed block ${state.lastScannedBlock}`);
}

main().catch((error) => {
  console.error(`[${OPERATOR ?? "unknown"}] FAIL: registry synchronization:`, error?.message ?? error);
  process.exitCode = 1;
});
