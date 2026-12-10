/**
 * Full M1 live revocation and stale-cache demonstration.
 *
 * It is the sandbox's "revocation" tool (compose.sandbox.yaml). Stages, on a
 * running sandbox:
 *  prepare  -> create a SEPARATE active sender and wait for ALLOW everywhere
 *  revoke   -> with Tele2 worker stopped, revoke on Besu, demonstrate temporary
 *              Tele2 ALLOW, LMT/Bite BLOCK, then Tele2 SNAPSHOT_STALE BLOCK
 *  recover  -> after Tele2 worker restarts, verify SENDER_REVOKED BLOCK.
 *  abandon  -> give up an unfinished scenario so that prepare can start a new
 *              one. Needed when the prepared sender expired (two hours after
 *              prepare) before revoke ran, because revoke then cannot succeed.
 *
 * No real telecom integration; this is a deterministic academic acceptance
 * scenario exercising live Besu, persistent PostgreSQL and the HTTP API.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { SENDER_REGISTRY_ABI } from "../../packages/registry-abi/src/sender-registry.mjs";
import { Contract, JsonRpcProvider, Wallet } from "ethers";
import { runPsql } from "./postgres.mjs";

const stage = process.argv[2];
const RPC = process.env.BESU_RPC_URL ?? "http://besu-lmt:8545";
const API = process.env.SMS_API_URL ?? "http://sms-gateway:3000";
const DIR = process.env.SMS_FIXTURE_DIR ?? "/fixture/api";
const DEPLOYMENT_FILE = process.env.BESU_DEPLOYMENT_FILE ?? "/deployment/deployment.json";
const SIGNER_FILE = process.env.BESU_VERIFIER_KEY_FILE ?? "/verifier-key/verifier.key";
const TEST_FILE = resolve(DIR, "revocation-test.json");
const MAX_AGE = Number(process.env.MAX_SNAPSHOT_AGE_SECONDS ?? 60);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
// Phases after which prepare may start a new scenario.
const FINISHED = ["complete", "abandoned"];

async function existingTest() {
  try {
    return JSON.parse(await readFile(TEST_FILE, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function atomicTestRecord(value) {
  const temp = TEST_FILE + "." + randomBytes(5).toString("hex") + ".tmp";
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  await rename(temp, TEST_FILE);
}

function safeSql(text) {
  assert.match(text, /^(?:0x[0-9a-fA-F]{64}|[0-9a-fA-F]{8}-[0-9a-fA-F-]{27})$/,
    "SQL identity must be a synthetic fixed-width identifier");
  return "'" + text + "'";
}

async function makeContract() {
  const [record, key] = await Promise.all([
    readFile(DEPLOYMENT_FILE, "utf8").then(JSON.parse),
    readFile(SIGNER_FILE, "utf8").then((data) => data.trim()),
  ]);
  const provider = new JsonRpcProvider(RPC);
  assert.equal(Number((await provider.getNetwork()).chainId), record.chainId);
  assert.equal(record.chainId, 13378, "Refuse non-laboratory network");
  assert.notEqual(await provider.getCode(record.contractAddress), "0x");
  const verifier = new Wallet(key.startsWith("0x") ? key : "0x" + key, provider);
  assert.equal(verifier.address.toLowerCase(), record.verifierAddress.toLowerCase());
  return new Contract(record.contractAddress, SENDER_REGISTRY_ABI, verifier);
}

async function requestDecision(operator, name, secrets) {
  const response = await fetch(`${API}/v1/operators/${operator}/sms-check`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + secrets.aggregatorA,
      "x-client-authorization": "Bearer " + secrets.clientGood,
    },
    body: JSON.stringify({ senderId: name }),
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(response.status, 200, `Unexpected ${operator} HTTP status`);
  return response.json();
}

async function waitDecision(operator, name, secrets, expected, minimumBlock = 0, maxMs = 120000) {
  const cutoff = Date.now() + maxMs;
  let last;
  while (Date.now() < cutoff) {
    last = await requestDecision(operator, name, secrets);
    if (last.reason === expected && last.action === (expected === "ALLOWED" ? "ALLOW" : "BLOCK") &&
        last.snapshotBlockNumber >= minimumBlock) return last;
    await sleep(1000);
  }
  throw new Error(`${operator} did not reach ${expected}, last=${JSON.stringify(last)}`);
}

async function main() {
  assert.ok(["prepare", "revoke", "recover", "abandon"].includes(stage),
    "Use one of: prepare, revoke, recover, abandon");
  assert.ok(Number.isSafeInteger(MAX_AGE) && MAX_AGE >= 10 && MAX_AGE <= 3600);

  if (stage === "abandon") {
    // Only the local record changes. A sender that prepare registered stays on
    // the chain, as every registered name does, and expires by itself.
    const previous = await existingTest();
    if (!previous || FINISHED.includes(previous.phase)) {
      console.log("PASS: no unfinished revocation scenario to abandon.");
      return;
    }
    await atomicTestRecord({ ...previous, phase: "abandoned", abandonedFrom: previous.phase });
    console.log(`PASS: abandoned the unfinished scenario for ${previous.senderId} (it was "${previous.phase}"). ` +
      "Make sure the Tele2 worker is running, then run prepare for a new one.");
    return;
  }

  const [fixture, secrets] = await Promise.all([
    readFile(resolve(DIR, "fixture.json"), "utf8").then(JSON.parse),
    readFile(resolve(DIR, "secrets.json"), "utf8").then(JSON.parse),
  ]);

  if (stage === "prepare") {
    const previous = await existingTest();
    if (previous && !FINISHED.includes(previous.phase)) {
      throw new Error(`An earlier revocation scenario for ${previous.senderId} is unfinished ("${previous.phase}"); ` +
        "resume it, or run the abandon stage, before preparing another");
    }
    const contract = await makeContract();
    const senderId = ("R8" + randomBytes(4).toString("hex")).toUpperCase();
    const validUntil = Math.floor(Date.now() / 1000) + 2 * 3600;
    const zeroFee = { type: 0, gasPrice: 0n, gasLimit: 500000n };
    const reg = await contract.registerSender(senderId, fixture.organisationId, validUntil, zeroFee);
    const regReceipt = await reg.wait(1, 120000);
    assert.equal(regReceipt?.status, 1);
    const route = await contract.setAggregatorAuthorization(senderId, fixture.aggregatorA, true, zeroFee);
    const routeReceipt = await route.wait(1, 120000);
    assert.equal(routeReceipt?.status, 1);

    const key = await contract.senderIdKey(senderId);
    await runPsql(`
      INSERT INTO client_sender_grants
        (client_account_id, aggregator_id, organisation_id, sender_id_key, active)
      VALUES (${safeSql(fixture.clientGood)}, ${safeSql(fixture.aggregatorA)},
              ${safeSql(fixture.organisationId)}, ${safeSql(key)}, true)
      ON CONFLICT (client_account_id, sender_id_key)
      DO UPDATE SET active = EXCLUDED.active;
    `);

    for (const operator of ["LMT", "Tele2", "Bite"]) {
      const decision = await waitDecision(operator, senderId, secrets, "ALLOWED",
        routeReceipt.blockNumber);
      console.log(`  ${operator}: ALLOW active sender at operator block ${decision.snapshotBlockNumber}`);
    }
    await atomicTestRecord({ phase: "prepared", senderId,
      registrationBlock: regReceipt.blockNumber,
      routeBlock: routeReceipt.blockNumber });
    console.log(`PASS: separate active revocation-test sender ${senderId} authorised on all three operator caches.`);
    return;
  }

  const state = await existingTest();
  assert.ok(state?.senderId, "Run prepare before revoke/recover");
  if (stage === "revoke") {
    assert.equal(state.phase, "prepared", "Revocation test is not in prepared state");
    // Immediately before revocation, the stopped Tele2 worker must still have
    // a fresh active snapshot. Stop Tele2 just before invoking this stage.
    const before = await requestDecision("Tele2", state.senderId, secrets);
    assert.equal(before.reason, "ALLOWED",
      `Tele2 answered ${before.reason}, not ALLOWED. If its cache is stale, restart/catch up Tele2, then stop it ` +
      "again. If the test sender expired (two hours after prepare), run the abandon stage and prepare a new one");

    const contract = await makeContract();
    const tx = await contract.revokeSender(state.senderId, {
      type: 0, gasPrice: 0n, gasLimit: 500000n,
    });
    const receipt = await tx.wait(1, 120000);
    assert.equal(receipt?.status, 1);
    // Store the revocation block immediately, before polling the other caches.
    await atomicTestRecord({ ...state, phase: "revoked", revocationBlock: receipt.blockNumber });

    const stillAllow = await requestDecision("Tele2", state.senderId, secrets);
    assert.deepEqual({ action: stillAllow.action, reason: stillAllow.reason },
      { action: "ALLOW", reason: "ALLOWED" },
      "Tele2 must briefly retain its PRE-revocation cached view while stopped");
    assert.ok(stillAllow.snapshotBlockNumber < receipt.blockNumber);
    console.log(`  Tele2 stopped: temporarily ALLOW at block ${stillAllow.snapshotBlockNumber} before revocation block ${receipt.blockNumber}`);

    for (const operator of ["LMT", "Bite"]) {
      const decision = await waitDecision(operator, state.senderId, secrets,
        "SENDER_REVOKED", receipt.blockNumber);
      console.log(`  ${operator}: BLOCK SENDER_REVOKED at block ${decision.snapshotBlockNumber}`);
    }
    const stale = await waitDecision("Tele2", state.senderId, secrets,
      "SNAPSHOT_STALE", 0, (MAX_AGE + 45) * 1000);
    assert.ok(stale.snapshotBlockNumber < receipt.blockNumber,
      "Stopped Tele2 unexpectedly updated after revocation");
    console.log(`  Tele2 stopped: BLOCK SNAPSHOT_STALE at block ${stale.snapshotBlockNumber}`);
    console.log("PASS: actual chain revocation propagated to two operators; stopped Tele2 eventually failed closed.");
    return;
  }

  assert.ok(state.phase === "revoked" || state.phase === "complete",
    `Nothing to recover: the scenario is "${state.phase}"`);
  const recovered = await waitDecision("Tele2", state.senderId, secrets,
    "SENDER_REVOKED", state.revocationBlock);
  console.log(`  Tele2 resumed: BLOCK SENDER_REVOKED at block ${recovered.snapshotBlockNumber}`);
  if (state.phase !== "complete") await atomicTestRecord({ ...state, phase: "complete" });
  console.log("PASS: stopped operator recovered its persisted cursor and rejects revoked Sender ID.");
}

main().catch((error) => {
  console.error(`FAIL: revocation and cache-delay scenario (${stage ?? "unknown"}):`,
    error?.message ?? error);
  process.exitCode = 1;
});
