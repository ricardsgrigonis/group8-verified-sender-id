import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { id } from "ethers";
import { ApplicationIdentity, mockKyb } from "../dist/application-identity.js";

const cases = [
  {
    description: "verifies an active organisation and its representative",
    organisation: "demo-a", evidence: "fixture:demo-a",
    businessVerified: true, representationVerified: true,
  },
  {
    description: "rejects evidence for a different stored organisation even when the representative matches",
    organisation: "demo-b", evidence: "fixture:demo-a",
    businessVerified: false, representationVerified: false,
  },
  {
    description: "requires representation even when the active organisation matches",
    organisation: "demo-b", evidence: "fixture:demo-b",
    businessVerified: true, representationVerified: false,
  },
  {
    description: "reports inactive status independently of representation",
    organisation: "demo-a", evidence: "fixture:inactive",
    businessVerified: false, representationVerified: true,
  },
];

for (const scenario of cases) {
  test(scenario.description, () => {
    const check = mockKyb("applicant-a", id(scenario.organisation), scenario.evidence);
    assert.equal(check.evidenceRef, scenario.evidence);
    assert.equal(check.businessVerified, scenario.businessVerified);
    assert.equal(check.representationVerified, scenario.representationVerified);
    assert.equal(check.result, scenario.businessVerified && scenario.representationVerified ? "VERIFIED" : "FAILED");
  });
}

// --- authenticate(): the review API's only access check ------------------------------

const tokens = {
  "applicant-a": "1".repeat(64),
  "applicant-b": "2".repeat(64),
  "reviewer-a": "3".repeat(64),
  "reviewer-b": "4".repeat(64),
};
const digests = Object.fromEntries(
  Object.entries(tokens).map(([actor, token]) => [actor, createHash("sha256").update(token).digest("hex")]),
);

/** An ApplicationIdentity built from this credentials file content, or with no file when undefined. */
function identityWith(t, content) {
  const previous = process.env.M2_CREDENTIALS_FILE;
  t.after(() => {
    if (previous === undefined) delete process.env.M2_CREDENTIALS_FILE;
    else process.env.M2_CREDENTIALS_FILE = previous;
  });
  if (content === undefined) {
    delete process.env.M2_CREDENTIALS_FILE;
  } else {
    const dir = mkdtempSync(join(tmpdir(), "m2-identity-test-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "credentials.json");
    writeFileSync(file, JSON.stringify(content));
    process.env.M2_CREDENTIALS_FILE = file;
  }
  return () => new ApplicationIdentity();
}

test("each of the four actors is recognised with its role and organisation", (t) => {
  const identity = identityWith(t, digests)();
  assert.deepEqual(identity.authenticate(`Bearer ${tokens["applicant-a"]}`),
    { id: "applicant-a", role: "applicant", organisation: "demo-a" });
  assert.deepEqual(identity.authenticate(`Bearer ${tokens["applicant-b"]}`),
    { id: "applicant-b", role: "applicant", organisation: "demo-b" });
  assert.deepEqual(identity.authenticate(`Bearer ${tokens["reviewer-a"]}`), { id: "reviewer-a", role: "reviewer" });
  assert.deepEqual(identity.authenticate(`Bearer ${tokens["reviewer-b"]}`), { id: "reviewer-b", role: "reviewer" });
});

test("a missing, malformed or unknown token is unauthenticated", (t) => {
  const identity = identityWith(t, digests)();
  const token = tokens["applicant-a"];
  for (const header of [
    undefined,
    "",
    token,                              // no scheme
    `bearer ${token}`,                  // scheme in lower case
    `Bearer ${token.toUpperCase().replace(/1/g, "A")}`, // upper-case hex
    `Bearer ${token.slice(1)}`,         // 63 characters
    `Bearer ${token}0`,                 // 65 characters
    `Bearer ${token} `,                 // trailing space
    `Bearer  ${token}`,                 // two spaces
    `Bearer ${"5".repeat(64)}`,         // well-formed, but nobody's token
    `Bearer ${digests["applicant-a"]}`, // the stored digest is not a token
  ]) {
    assert.throws(() => identity.authenticate(header), UnauthorizedException, JSON.stringify(header));
  }
});

test("a valid token of the wrong role is forbidden, not unauthenticated", (t) => {
  const identity = identityWith(t, digests)();
  assert.throws(() => identity.authenticate(`Bearer ${tokens["applicant-a"]}`, "reviewer"), ForbiddenException);
  assert.throws(() => identity.authenticate(`Bearer ${tokens["reviewer-b"]}`, "applicant"), ForbiddenException);
  assert.equal(identity.authenticate(`Bearer ${tokens["reviewer-b"]}`, "reviewer").id, "reviewer-b");
});

test("without a credentials file nobody is let in", (t) => {
  const identity = identityWith(t, undefined)();
  for (const token of Object.values(tokens)) {
    assert.throws(() => identity.authenticate(`Bearer ${token}`), UnauthorizedException);
  }
});

test("a credentials file missing an actor, repeating a digest or holding a malformed digest stops startup", (t) => {
  const { "reviewer-b": _, ...missing } = digests;
  for (const [label, content] of [
    ["missing reviewer-b", missing],
    ["two actors with one token", { ...digests, "reviewer-b": digests["reviewer-a"] }],
    ["upper-case digest", { ...digests, "applicant-a": digests["applicant-a"].toUpperCase() }],
    ["short digest", { ...digests, "applicant-a": digests["applicant-a"].slice(1) }],
    ["digest not a string", { ...digests, "applicant-a": 1 }],
  ]) {
    assert.throws(identityWith(t, content), { message: /distinct SHA-256 digests/ }, label);
  }
});
