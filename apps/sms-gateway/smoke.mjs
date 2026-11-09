/**
 * Live SMS ingress acceptance: real Besu sender, real PostgreSQL snapshots,
 * two separately authenticated test principals and independent policy checks.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const API = process.env.SMS_API_URL ?? "http://sms-api:3000";
const FIXTURE_DIR = process.env.SMS_FIXTURE_DIR ?? "/fixture/api";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function attempt(operator, senderId, aggregatorToken, clientToken, extra = {}) {
  const response = await fetch(`${API}/v1/operators/${operator}/sms-check`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(aggregatorToken ? { authorization: `Bearer ${aggregatorToken}` } : {}),
      ...(clientToken ? { "x-client-authorization": `Bearer ${clientToken}` } : {}),
    },
    body: JSON.stringify({ senderId, ...extra }),
    signal: AbortSignal.timeout(7000),
  });
  return { status: response.status, decision: await response.json() };
}

async function main() {
  const [fixture, secrets] = await Promise.all([
    readFile(`${FIXTURE_DIR}/fixture.json`, "utf8").then(JSON.parse),
    readFile(`${FIXTURE_DIR}/secrets.json`, "utf8").then(JSON.parse),
  ]);
  const operators = ["LMT", "Tele2", "Bite"];
  const readyDeadline = Date.now() + 120000;
  // Workers update asynchronously, so wait for the authorised on-chain route
  // and off-chain grant to appear in each LOCAL PostgreSQL projection.
  for (const operator of operators) {
    let result;
    while (Date.now() < readyDeadline) {
      result = await attempt(operator, fixture.senderId, secrets.aggregatorA, secrets.clientGood);
      if (result.status === 200 && result.decision.action === "ALLOW") break;
      await sleep(1500);
    }
    assert.equal(result?.status, 200, `Unexpected HTTP result for ${operator}`);
    assert.equal(result.decision.reason, "ALLOWED",
      `${operator} failed authorised local-snapshot SMS: ${JSON.stringify(result.decision)}`);
    assert.ok(result.decision.snapshotBlockNumber >= 0);
    console.log(`  ${operator}: ALLOW using local snapshot block ${result.decision.snapshotBlockNumber}`);
  }

  const scenarios = [
    ["unauthorised route", secrets.aggregatorB, secrets.clientGood, "AGGREGATOR_NOT_AUTHORISED"],
    ["ungranted customer", secrets.aggregatorA, secrets.clientOther, "CLIENT_NOT_AUTHORISED"],
    ["unknown aggregator credential", "X".repeat(43), secrets.clientGood, "AGGREGATOR_UNAUTHENTICATED"],
    ["missing client credential", secrets.aggregatorA, null, "CLIENT_UNAUTHENTICATED"],
  ];
  for (const [label, agg, client, reason] of scenarios) {
    const result = await attempt("LMT", fixture.senderId, agg, client);
    assert.equal(result.status, 200, label);
    assert.deepEqual({ action: result.decision.action, reason: result.decision.reason },
      { action: "BLOCK", reason }, label);
    console.log(`  ${label}: BLOCK ${reason}`);
  }

  const forged = await attempt("LMT", fixture.senderId,
    secrets.aggregatorA, secrets.clientGood, { clientAccountId: fixture.clientOther });
  assert.equal(forged.status, 400, "SMS payload must not supply identity claims");
  assert.equal(forged.decision.error, "INVALID_SMS_REQUEST");
  console.log("  forged payload identity: 400 INVALID_SMS_REQUEST");

  console.log("PASS: real local DB-backed SMS ALLOW/BLOCK and independent aggregator/client credentials.");
  console.log("  Academic bearer-token simulation; not real telecom or KYB authentication.");
}

main().catch((error) => {
  console.error("FAIL: live SMS API smoke:", error?.message ?? error);
  process.exitCode = 1;
});
