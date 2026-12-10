import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { UnauthorizedException } from "@nestjs/common";
import { validateCredentialConfig } from "../../../packages/sms-gateway-core/src/gateway.mjs";
import { ApplicationIdentity } from "../dist/application-identity.js";
import { SessionController, SmsIdentityController } from "../dist/identity.controller.js";

const sha256 = (value) => createHash("sha256").update(value, "utf8").digest("hex");

// --- GET /session ---------------------------------------------------------------

const reviewTokens = {
  "applicant-a": "a".repeat(64),
  "applicant-b": "b".repeat(64),
  "reviewer-a": "c".repeat(64),
  "reviewer-b": "d".repeat(64),
};

function sessionController(t) {
  const directory = mkdtempSync(join(tmpdir(), "session-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "credentials.json");
  writeFileSync(file, JSON.stringify(Object.fromEntries(
    Object.entries(reviewTokens).map(([id, token]) => [id, sha256(token)]),
  )));
  const previous = process.env.M2_CREDENTIALS_FILE;
  process.env.M2_CREDENTIALS_FILE = file;
  try {
    return new SessionController(new ApplicationIdentity());
  } finally {
    if (previous === undefined) delete process.env.M2_CREDENTIALS_FILE;
    else process.env.M2_CREDENTIALS_FILE = previous;
  }
}

test("session names the actor a review token belongs to", (t) => {
  const controller = sessionController(t);
  assert.deepEqual(controller.session(`Bearer ${reviewTokens["applicant-b"]}`),
    { id: "applicant-b", role: "applicant", organisation: "demo-b" });
  assert.deepEqual(controller.session(`Bearer ${reviewTokens["reviewer-a"]}`),
    { id: "reviewer-a", role: "reviewer", organisation: null });
});

test("session refuses a missing, malformed or unknown token", (t) => {
  const controller = sessionController(t);
  for (const header of [undefined, "", reviewTokens["applicant-a"], `Bearer ${"e".repeat(64)}`]) {
    assert.throws(() => controller.session(header), UnauthorizedException, String(header));
  }
});

// --- GET /v1/sms-identity ---------------------------------------------------------

const AGGREGATOR_A = "0x" + "a1".repeat(32);
const AGGREGATOR_B = "0x" + "b2".repeat(32);
const CLIENT_GOOD = "11111111-1111-4111-8111-111111111111";
const CLIENT_OTHER = "22222222-2222-4222-8222-222222222222";
const smsKeys = {
  aggregatorA: "aggregator-a-key-".padEnd(43, "x"),
  aggregatorB: "aggregator-b-key-".padEnd(43, "y"),
  clientGood: "client-good-key-".padEnd(43, "z"),
  clientOther: "client-other-key-".padEnd(43, "w"),
};
const credentials = validateCredentialConfig({
  aggregators: [
    { id: AGGREGATOR_A, sha256: sha256(smsKeys.aggregatorA) },
    { id: AGGREGATOR_B, sha256: sha256(smsKeys.aggregatorB) },
  ],
  clients: [
    { id: CLIENT_GOOD, sha256: sha256(smsKeys.clientGood) },
    { id: CLIENT_OTHER, sha256: sha256(smsKeys.clientOther) },
  ],
});
const smsIdentity = new SmsIdentityController({ credentials });

test("sms identity names the aggregator and the client account of the presented keys", () => {
  assert.deepEqual(
    smsIdentity.identify(`Bearer ${smsKeys.aggregatorB}`, `Bearer ${smsKeys.clientGood}`),
    { aggregator: { id: AGGREGATOR_B }, client: { id: CLIENT_GOOD } },
  );
  assert.deepEqual(smsIdentity.identify(`Bearer ${smsKeys.aggregatorA}`, undefined),
    { aggregator: { id: AGGREGATOR_A }, client: null });
});

test("sms identity does not accept a key of the other kind or an unknown key", () => {
  assert.deepEqual(
    smsIdentity.identify(`Bearer ${smsKeys.clientOther}`, `Bearer ${smsKeys.aggregatorA}`),
    { aggregator: null, client: null },
  );
  assert.deepEqual(smsIdentity.identify(`Bearer ${"q".repeat(43)}`, undefined), { aggregator: null, client: null });
  assert.deepEqual(smsIdentity.identify(undefined, undefined), { aggregator: null, client: null });
});
