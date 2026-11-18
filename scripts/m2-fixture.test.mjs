import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ensureFixture } from "./m2-fixture.mjs";

const tokens = { "applicant-a": "1".repeat(64), "applicant-b": "2".repeat(64),
  "reviewer-a": "3".repeat(64), "reviewer-b": "4".repeat(64) };
const hashes = Object.fromEntries(Object.entries(tokens).map(([id, token]) =>
  [id, createHash("sha256").update(token).digest("hex")]));

test("reuses existing synthetic tokens and detects a mismatched pair", t => {
  const dir = mkdtempSync(join(tmpdir(), "m2-fixture-test-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const tokensPath = join(dir, "tokens.json");
  const hashesPath = join(dir, "credentials.json");
  writeFileSync(tokensPath, JSON.stringify(tokens));
  ensureFixture(dir);
  assert.deepEqual(JSON.parse(readFileSync(hashesPath, "utf8")), hashes);
  ensureFixture(dir);
  const mismatched = JSON.stringify({ ...hashes, "applicant-a": "a".repeat(64) });
  writeFileSync(hashesPath, mismatched);
  assert.throws(() => ensureFixture(dir), /do not match/);
  assert.equal(readFileSync(hashesPath, "utf8"), mismatched);
  assert.equal(readFileSync(tokensPath, "utf8"), JSON.stringify(tokens));
});

test("hashes alone never cause unrelated tokens to be issued", t => {
  const dir = mkdtempSync(join(tmpdir(), "m2-fixture-test-"));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, "credentials.json"), JSON.stringify(hashes));
  assert.throws(() => ensureFixture(dir), /original tokens/);
  assert.equal(existsSync(join(dir, "tokens.json")), false);
});
