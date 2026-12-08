import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CredentialsService } from "../dist/credentials.service.js";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const config = {
  aggregators: [
    { id: "0x" + "a".repeat(64), sha256: sha256("aggregator-a") },
    { id: "0x" + "b".repeat(64), sha256: sha256("aggregator-b") },
  ],
  clients: [
    { id: "11111111-1111-4111-8111-111111111111", sha256: sha256("client-good") },
    { id: "22222222-2222-4222-8222-222222222222", sha256: sha256("client-other") },
  ],
};

/** Runs onModuleInit with SMS_AUTH_CONFIG_FILE pointing at this content (a string is written as is). */
async function loadWith(t, content) {
  const dir = mkdtempSync(join(tmpdir(), "sms-credentials-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "credentials.json");
  if (content !== undefined) writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  const previous = process.env.SMS_AUTH_CONFIG_FILE;
  process.env.SMS_AUTH_CONFIG_FILE = file;
  t.after(() => {
    if (previous === undefined) delete process.env.SMS_AUTH_CONFIG_FILE;
    else process.env.SMS_AUTH_CONFIG_FILE = previous;
  });
  const service = new CredentialsService();
  await service.onModuleInit();
  return service;
}

test("valid SMS credentials are loaded as digests only", async (t) => {
  const service = await loadWith(t, config);
  const { aggregators, clients } = service.credentials;
  assert.deepEqual(aggregators.map((entry) => entry.id), config.aggregators.map((row) => row.id));
  assert.deepEqual(clients.map((entry) => entry.id), config.clients.map((row) => row.id));
  assert.ok(aggregators.every((entry) => Buffer.isBuffer(entry.digest) && entry.digest.length === 32));
});

test("using the credentials before they are loaded is an error", () => {
  assert.throws(() => new CredentialsService().credentials, { message: "SMS credentials have not been loaded" });
});

test("a missing SMS credentials file stops startup", async (t) => {
  await assert.rejects(loadWith(t, undefined), { code: "ENOENT" });
});

test("unreadable or invalid SMS credentials stop startup", async (t) => {
  for (const [label, content] of [
    ["not JSON", "{"],
    ["no clients", { aggregators: config.aggregators }],
    ["one aggregator only", { ...config, aggregators: config.aggregators.slice(0, 1) }],
    ["malformed aggregator ID", { ...config, aggregators: [{ ...config.aggregators[0], id: "0x12" }, config.aggregators[1]] }],
    ["one key for an aggregator and a client", { ...config, clients: [{ ...config.clients[0], sha256: config.aggregators[0].sha256 }, config.clients[1]] }],
  ]) {
    await assert.rejects(loadWith(t, content), Error, label);
  }
});
