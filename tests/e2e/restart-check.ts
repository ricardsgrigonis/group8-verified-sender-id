// Run from the repository root against the existing tsr-e2e sandbox.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { request } from "@playwright/test";
import { activeName, as, json, OPERATORS, smsCheck, waitForOperators } from "./support/api.ts";
import { seededSender } from "./support/tokens.ts";

const compose = ["compose", "-p", "tsr-e2e", "-f", "compose.sandbox.yaml"];
const env = { ...process.env, SANDBOX_HTTP_PORT: "18080", SANDBOX_CHAIN_PREFIX: "172.29.190" };
const api = await request.newContext({ baseURL: "http://127.0.0.1:18080" });

function receipt(hash: string) {
  // Query Besu directly from the private network, independently of the application's DB.
  const readReceipt = `
    const response = await fetch(process.env.BESU_RPC_URL, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [process.argv[1]] }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error("Besu HTTP " + response.status);
    const reply = await response.json();
    if (!reply.result) throw Error("Registration receipt missing");
    console.log(JSON.stringify(reply.result));
  `;
  return JSON.parse(execFileSync("docker", [...compose, "exec", "-T", "sync-lmt",
    "node", "--input-type=module", "-e", readReceipt, hash], { env, encoding: "utf8" }));
}

async function observe(id: string, canonical: string, hash: string) {
  const detail = await json(await as(api, "applicant-a").get("/applications/" + id), 200);
  assert.equal(detail.application.status, "ACTIVE");
  assert.equal(detail.application.chainTxHash, hash);
  const chain = receipt(hash);
  assert.equal(chain.transactionHash, hash);
  assert.equal(chain.status, "0x1");
  assert.match(chain.blockHash, /^0x[0-9a-f]{64}$/i);
  await waitForOperators(api, canonical);
  const decisions = [];
  for (const operator of OPERATORS) {
    for (const [senderId, action, reason] of [
      [seededSender(), "ALLOW", "ALLOWED"],
      [canonical, "BLOCK", "AGGREGATOR_NOT_AUTHORISED"],
    ]) {
      const decision = await json(await smsCheck(api, "api", operator, { senderId }, {
        aggregator: "aggregatorA", client: "clientGood",
      }), 200);
      assert.deepEqual([decision.operatorId, decision.action, decision.reason], [operator, action, reason]);
      decisions.push([operator, senderId, decision.action, decision.reason]);
    }
  }
  return { application: detail.application, history: detail.history, chain, decisions };
}

try {
  const { id, canonical, record } = await activeName(api);
  const hash = record.chainTxHash;
  assert.match(hash, /^0x[0-9a-f]{64}$/i);
  const before = await observe(id, canonical, hash);
  console.log("Restarting tsr-e2e with registered sender", canonical, "and transaction", hash);
  execFileSync("docker", [...compose, "stop"], { env, stdio: "inherit" });
  execFileSync("docker", [...compose, "up", "-d", "--wait", "--wait-timeout", "900"], { env, stdio: "inherit" });
  assert.deepEqual(await observe(id, canonical, hash), before);
  console.log("PASS: application, audit history, Besu receipt and all three operators' SMS decisions survived restart");
} finally {
  await api.dispose();
}
