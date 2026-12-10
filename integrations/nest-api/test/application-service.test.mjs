import assert from "node:assert/strict";
import test from "node:test";
import { id } from "ethers";
import { ApplicationService } from "../dist/application.service.js";

const applicationId = "550e8400-e29b-41d4-a716-446655440000";
const applicant = { role: "applicant", id: "applicant-a", organisation: "demo-a" };
const reviewer = { role: "reviewer", id: "reviewer-a" };
const secondReviewer = { role: "reviewer", id: "reviewer-b" };
const txHash = "0x" + "ab".repeat(32);
const raw = "0xsigned-registration";

/** An application in review with a verified company check, unless overridden. */
const record = (overrides = {}) => ({
  id: applicationId,
  organisationId: id("demo-a"),
  requestedSenderId: "Test01",
  canonicalSenderId: "test01",
  nameAssessment: { canonicalSenderId: "test01", result: "AVAILABLE", reasons: [] },
  status: "UNDER_REVIEW",
  mockKybStatus: "VERIFIED",
  mockKybEvidenceRef: "fixture:demo-a",
  lastReviewerId: null,
  decisionReason: null,
  appeal: null,
  chainTxHash: null,
  ...overrides,
});
const stored = (overrides = {}, signed = null) => ({ record: record(overrides), applicant_id: "applicant-a", signed_registration: signed });

/**
 * A pooled client that answers each statement from a table of
 * [text it contains, rows | (params, call) => rows]; the first match wins.
 * `call` counts the matches of that entry, for statements run twice.
 */
function fakeDb(overrides = []) {
  const statements = [];
  const handlers = [
    ...overrides,
    ["pg_try_advisory_xact_lock", [{ locked: true }]],
    ["FOR UPDATE", [{ application_id: applicationId }]],
    ["AS record", [stored()]],
    ["FROM protected_sender_names", [{ canonical_sender_id: "csdd" }, { canonical_sender_id: "swedbank" }]],
  ].map(([pattern, rows]) => ({ pattern, rows, calls: 0 }));
  const client = {
    async query(sql, params = []) {
      const text = sql.replace(/\s+/g, " ").trim();
      statements.push({ text, params });
      const match = handlers.find((handler) => text.includes(handler.pattern));
      if (!match) return { rows: [], rowCount: 0 };
      match.calls += 1;
      const rows = typeof match.rows === "function" ? match.rows(params, match.calls) : match.rows;
      if (rows instanceof Error) throw rows;
      return { rows, rowCount: rows.length };
    },
    release() {},
  };
  const starting = (prefix) => statements.filter((s) => s.text.startsWith(prefix));
  return {
    db: { connect: async () => client },
    statements,
    starting,
    commands: () => statements.map((s) => s.text.split(" ", 1)[0]),
    audits: () => starting("INSERT INTO sender_application_audit").map((s) => s.params[2]),
  };
}

function fakeChain({ reserved = false, outcome = { outcome: "confirmed", hash: txHash } } = {}) {
  const calls = [];
  return {
    calls,
    called: (name) => calls.filter(([call]) => call === name),
    reserved: async (...args) => { calls.push(["reserved", ...args]); return reserved; },
    sign: async (...args) => { calls.push(["sign", ...args]); return raw; },
    confirm: async (...args) => { calls.push(["confirm", ...args]); return outcome; },
  };
}

const service = (db, chain = fakeChain()) => new ApplicationService(db, chain);

// --- View ------------------------------------------------------------------------------

test("a malformed history cursor is refused before the database", async () => {
  const { db, statements } = fakeDb();
  for (const after of ["abc", "-1", "1.5", "12345678901234567890", "9223372036854775808", 5]) {
    await assert.rejects(service(db).get(applicationId, reviewer, after), { status: 400 }, String(after));
  }
  assert.equal(statements.length, 0);
});

test("history comes in pages of 50 with the next cursor only when more exist", async () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ sequence: String(i + 101), action: "MOCK_KYB_CHECKED" }));
  const full = fakeDb([["FROM sender_application_audit", rows(51)]]);
  const page = await service(full.db).get(applicationId, reviewer, "100");
  assert.equal(page.history.length, 50);
  assert.equal(page.nextHistoryCursor, "150");
  assert.deepEqual(full.starting("SELECT sequence").at(0).params, [applicationId, "100", 51]);

  const last = fakeDb([["FROM sender_application_audit", rows(50)]]);
  assert.equal((await service(last.db).get(applicationId, reviewer)).nextHistoryCursor, null);
});

test("a malformed application ID is refused", async () => {
  const { db } = fakeDb();
  await assert.rejects(service(db).get("not-a-uuid", reviewer), { status: 400 });
});

test("applicants are limited to their own applications; others look absent, not forbidden", async () => {
  const own = fakeDb();
  await service(own.db).get(applicationId, applicant);
  assert.equal(own.starting("SELECT application_id FROM sender_applications").at(0).params[1], "applicant-a");

  const anyone = fakeDb();
  await service(anyone.db).get(applicationId, reviewer);
  assert.equal(anyone.starting("SELECT application_id FROM sender_applications").at(0).params[1], null);

  const other = fakeDb([["FOR UPDATE", []]]);
  await assert.rejects(service(other.db).get(applicationId, applicant), { status: 404 });
});

// --- List ------------------------------------------------------------------------------

const listed = (n) => Array.from({ length: n }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  requested_sender_id: `Name${i}`, canonical_sender_id: `name${i}`, status: "SUBMITTED",
  name_assessment: "AVAILABLE", risk_codes: [], mock_kyb_status: "PENDING", applicant_principal_id: "applicant-a",
  chain_tx_hash: null, appeal_outcome: null,
  created_at: `2026-12-08T10:00:${String(59 - i).padStart(2, "0")}.000000Z`, updated_at: "2026-12-08T10:01:00.000000Z",
}));

test("an applicant's list is filtered to them and asks for one extra row to detect more", async () => {
  const { db, starting } = fakeDb([["ORDER BY a.created_at DESC", listed(3)]]);
  const before = { createdAt: "2026-12-08T11:00:00.000000Z", id: applicationId };
  const page = await service(db).list(applicant, { statuses: ["SUBMITTED"], before, limit: 2 });
  assert.deepEqual(starting("SELECT a.application_id").at(0).params,
    ["applicant-a", ["SUBMITTED"], before.createdAt, applicationId, 3]);
  assert.equal(page.applications.length, 2);
  assert.deepEqual(Object.keys(page.applications[0]).sort(), [
    "appealOutcome", "applicantId", "canonicalSenderId", "chainTxHash", "createdAt", "id", "mockKybStatus",
    "nameAssessment", "requestedSenderId", "status", "updatedAt",
  ]);
  assert.ok(page.nextCursor);
});

test("a reviewer's list is unfiltered and has no next cursor on the last page", async () => {
  const { db, starting } = fakeDb([["ORDER BY a.created_at DESC", listed(2)]]);
  const page = await service(db).list(reviewer, { statuses: null, before: null, limit: 25 });
  assert.equal(starting("SELECT a.application_id").at(0).params[0], null);
  assert.equal(page.applications.length, 2);
  assert.equal(page.nextCursor, null);
});

// --- Submit ----------------------------------------------------------------------------

test("an invalid Sender ID is refused without asking the chain", async () => {
  const { db, statements } = fakeDb();
  const chain = fakeChain();
  for (const senderId of ["ab", "twelve-chars", "-abc", "1234", undefined]) {
    await assert.rejects(service(db, chain).submit({ senderId }, applicant), { status: 400 }, String(senderId));
  }
  assert.equal(chain.calls.length, 0);
  assert.equal(statements.length, 0);
});

test("a submission is stored with its audit entry in one transaction", async () => {
  const { db, commands, starting, audits } = fakeDb();
  const result = await service(db).submit({ senderId: "Test01" }, applicant);
  assert.equal(result.status, "SUBMITTED");
  assert.equal(result.organisationId, id("demo-a"));
  assert.deepEqual(commands(), ["BEGIN", "SELECT", "INSERT", "INSERT", "COMMIT"]);
  const insert = starting("INSERT INTO sender_applications").at(0).params;
  assert.deepEqual(insert.slice(1), [id("demo-a"), "applicant-a", "Test01", "test01", "AVAILABLE", []]);
  assert.deepEqual(audits(), ["SUBMITTED"]);
});

test("a name already on the chain is submitted as reserved", async () => {
  const { db } = fakeDb();
  const result = await service(db, fakeChain({ reserved: true })).submit({ senderId: "TEST01" }, applicant);
  assert.deepEqual(result.nameAssessment, { canonicalSenderId: "test01", result: "RESERVED", reasons: ["ALREADY_REGISTERED"] });
});

test("the protected names come from the database", async () => {
  const { db } = fakeDb();
  const result = await service(db).submit({ senderId: "Swedbnk" }, applicant);
  assert.deepEqual(result.nameAssessment.reasons, ["LOOKALIKE"]);
  assert.equal(result.nameAssessment.result, "REVIEW_REQUIRED");
});

// --- Company check (verify) --------------------------------------------------------------

test("an unknown evidence reference is refused", async () => {
  const { db, commands } = fakeDb();
  await assert.rejects(service(db).verify(applicationId, { evidenceRef: "fixture:nobody" }, reviewer), { status: 400 });
  assert.equal(commands().at(-1), "ROLLBACK");
});

test("a company check after a final decision is a conflict", async () => {
  const { db } = fakeDb([["AS record", [stored({ status: "REJECTED", lastReviewerId: "reviewer-a" })]]]);
  await assert.rejects(service(db).verify(applicationId, { evidenceRef: "fixture:demo-a" }, reviewer), { status: 409 });
});

test("a company check is saved with its result in the audit details", async () => {
  const { db, starting } = fakeDb([["AS record", [stored({ status: "SUBMITTED", mockKybStatus: "PENDING" })]]]);
  const result = await service(db).verify(applicationId, { evidenceRef: "fixture:inactive" }, reviewer);
  assert.equal(result.mockKybStatus, "FAILED");
  assert.equal(result.status, "UNDER_REVIEW");
  const audit = starting("INSERT INTO sender_application_audit").at(0).params;
  assert.equal(audit[2], "MOCK_KYB_CHECKED");
  assert.deepEqual(audit[4], {
    result: "FAILED", evidenceRef: "fixture:inactive", businessVerified: false, representationVerified: true,
  });
});

// --- Decide ------------------------------------------------------------------------------

// decide() and appeal() check their input synchronously, before they return a
// promise; an async wrapper turns that throw into a rejection either way.
test("an invalid decision or an empty reason is refused before the database", async () => {
  const { db, statements } = fakeDb();
  await assert.rejects(async () => service(db).decide(applicationId, { decision: "MAYBE", reason: "x" }, reviewer), { status: 400 });
  await assert.rejects(async () => service(db).decide(applicationId, { decision: "REJECT", reason: "  " }, reviewer), { status: 400 });
  assert.equal(statements.length, 0);
});

test("approving a name that is already on the chain is a conflict and writes nothing", async () => {
  const { db, commands, starting } = fakeDb();
  await assert.rejects(
    service(db, fakeChain({ reserved: true })).decide(applicationId, { decision: "APPROVE", reason: "ok" }, reviewer),
    { status: 409 },
  );
  assert.equal(commands().at(-1), "ROLLBACK");
  assert.equal(starting("INSERT INTO sender_application_reviews").length, 0);
});

test("approval checks the protected names again", async () => {
  // Available when submitted; "test01" has been protected since.
  const protectedSince = [["FROM protected_sender_names", [{ canonical_sender_id: "test01" }]]];
  const first = fakeDb(protectedSince);
  await assert.rejects(service(first.db).decide(applicationId, { decision: "APPROVE", reason: "ok" }, reviewer), { status: 409 });

  const second = fakeDb(protectedSince);
  const approved = await service(second.db).decide(
    applicationId, { decision: "APPROVE", reason: "Rights checked", rightsEvidenceReviewed: true }, reviewer,
  );
  assert.equal(approved.status, "APPROVED_PENDING_CHAIN");
  assert.deepEqual(approved.nameAssessment.reasons, ["PROTECTED_NAME"]);
});

test("approval needs a verified company check", async () => {
  const { db } = fakeDb([["AS record", [stored({ mockKybStatus: "FAILED" })]]]);
  await assert.rejects(service(db).decide(applicationId, { decision: "APPROVE", reason: "ok" }, reviewer), { status: 409 });
});

test("an approval saved and audited, with the review row", async () => {
  const { db, starting, audits } = fakeDb();
  const approved = await service(db).decide(applicationId, { decision: "APPROVE", reason: " Looks fine " }, reviewer);
  assert.equal(approved.status, "APPROVED_PENDING_CHAIN");
  assert.equal(approved.lastReviewerId, "reviewer-a");
  assert.equal(starting("INSERT INTO sender_application_reviews").at(0).params[4], "Looks fine");
  assert.equal(starting("UPDATE sender_application_appeals").length, 0);
  assert.deepEqual(audits(), ["APPROVED"]);
});

test("another approved application holding the name is a conflict", async () => {
  const duplicate = Object.assign(new Error("duplicate key"), { constraint: "sender_application_approved_name_idx" });
  const { db } = fakeDb([["UPDATE sender_applications SET name_assessment", duplicate]]);
  await assert.rejects(service(db).decide(applicationId, { decision: "APPROVE", reason: "ok" }, reviewer),
    { status: 409, message: "Another approved application already holds this name" });
});

test("other database errors are passed on unchanged", async () => {
  const broken = new Error("connection reset");
  const { db } = fakeDb([["INSERT INTO sender_application_reviews", broken]]);
  await assert.rejects(service(db).decide(applicationId, { decision: "REJECT", reason: "no" }, reviewer), broken);
});

const appealed = () => stored({
  status: "APPEALED", lastReviewerId: "reviewer-a", decisionReason: "No rights",
  appeal: { id: applicationId, explanation: "We own it", originalReviewerId: "reviewer-a", decidedBy: null, outcome: "OPEN" },
});

test("an appeal is decided by another reviewer and its outcome stored", async () => {
  const { db, starting } = fakeDb([["AS record", [appealed()]]]);
  const upheld = await service(db).decide(applicationId, { decision: "REJECT", reason: "Still no rights" }, secondReviewer);
  assert.equal(upheld.appeal.outcome, "UPHELD");
  assert.deepEqual(starting("UPDATE sender_application_appeals").at(0).params, [applicationId, "reviewer-b", "UPHELD"]);
});

test("the original reviewer cannot decide the appeal", async () => {
  const { db } = fakeDb([["AS record", [appealed()]]]);
  await assert.rejects(service(db).decide(applicationId, { decision: "APPROVE", reason: "ok" }, reviewer), { status: 409 });
});

// --- Appeal ------------------------------------------------------------------------------

test("an empty appeal explanation is refused", async () => {
  const { db, statements } = fakeDb();
  await assert.rejects(async () => service(db).appeal(applicationId, { explanation: "" }, applicant), { status: 400 });
  assert.equal(statements.length, 0);
});

test("only a rejected application can be appealed", async () => {
  const { db } = fakeDb();
  await assert.rejects(service(db).appeal(applicationId, { explanation: "Please" }, applicant), { status: 409 });
});

test("an appeal names the original reviewer and is audited", async () => {
  const { db, starting, audits } = fakeDb([["AS record", [stored({ status: "REJECTED", lastReviewerId: "reviewer-a" })]]]);
  const result = await service(db).appeal(applicationId, { explanation: "We own the brand" }, applicant);
  assert.equal(result.status, "APPEALED");
  assert.deepEqual(starting("INSERT INTO sender_application_appeals").at(0).params.slice(1),
    [applicationId, "We own the brand", "reviewer-a"]);
  assert.deepEqual(audits(), ["APPEAL_SUBMITTED"]);
});

// --- Register ----------------------------------------------------------------------------

const approvedRecord = { status: "APPROVED_PENDING_CHAIN", lastReviewerId: "reviewer-a", decisionReason: "ok" };

/** First lookup before signing, second after confirmation (with the stored transaction). */
const twoPhases = (first, second) => ["AS record", (_, call) => [call === 1 ? first : second]];

test("registration waits while another verifier transaction is being prepared", async () => {
  const { db } = fakeDb([["pg_try_advisory_xact_lock", [{ locked: false }]]]);
  const chain = fakeChain();
  await assert.rejects(service(db, chain).register(applicationId, reviewer), { status: 409 });
  assert.equal(chain.calls.length, 0);
});

test("an active application is returned without touching the chain", async () => {
  const { db } = fakeDb([["AS record", [stored({ ...approvedRecord, status: "ACTIVE", chainTxHash: txHash })]]]);
  const chain = fakeChain();
  assert.equal((await service(db, chain).register(applicationId, reviewer)).status, "ACTIVE");
  assert.equal(chain.calls.length, 0);
});

test("an application that is not approved cannot be registered", async () => {
  const { db } = fakeDb();
  await assert.rejects(service(db).register(applicationId, reviewer), { status: 409, message: "Approval required" });
});

test("another unconfirmed registration blocks this one", async () => {
  const { db } = fakeDb([
    ["AS record", [stored(approvedRecord)]],
    ["signed_registration IS NOT NULL", [{ application_id: "6ba7b810-9dad-41d1-80b4-00c04fd430c8", sender_id: "other01" }]],
  ]);
  const chain = fakeChain();
  await assert.rejects(service(db, chain).register(applicationId, reviewer), (error) => {
    assert.equal(error.getStatus(), 409);
    assert.match(error.getResponse().message, /^A prior registration needs confirmation: other01 \(application 6ba7b810-/);
    return true;
  });
  assert.equal(chain.called("sign").length, 0);
});

test("a registration is signed, stored, confirmed and recorded as active", async () => {
  const { db, starting, audits } = fakeDb([twoPhases(stored(approvedRecord), stored(approvedRecord, raw))]);
  const chain = fakeChain({ outcome: { outcome: "confirmed", hash: txHash.toUpperCase().replace("0X", "0x") } });
  const result = await service(db, chain).register(applicationId, reviewer);
  assert.equal(result.status, "ACTIVE");
  assert.equal(result.chainTxHash, txHash);
  assert.deepEqual(starting("UPDATE sender_applications SET signed_registration = $2").at(0).params, [applicationId, raw]);
  assert.equal(chain.called("confirm").at(0)[1], raw);
  assert.equal(starting("UPDATE sender_applications SET signed_registration = NULL").length, 1);
  assert.deepEqual(audits(), ["REGISTRATION_PREPARED", "REGISTERED"]);
});

test("a retry after a crash reuses the stored transaction instead of signing again", async () => {
  const { db, audits } = fakeDb([twoPhases(stored(approvedRecord, raw), stored(approvedRecord, raw))]);
  const chain = fakeChain();
  assert.equal((await service(db, chain).register(applicationId, reviewer)).status, "ACTIVE");
  assert.equal(chain.called("sign").length, 0);
  assert.equal(chain.called("confirm").at(0)[1], raw);
  assert.deepEqual(audits(), ["REGISTERED"]);
});

test("a registration one reviewer prepared and another completed names both in the audit entry", async () => {
  const { db, starting } = fakeDb([
    twoPhases(stored(approvedRecord, raw), stored(approvedRecord, raw)),
    ["action = 'REGISTRATION_PREPARED'", [{ actor_id: reviewer.id }]],
  ]);
  await service(db).register(applicationId, secondReviewer);
  const entry = starting("INSERT INTO sender_application_audit").at(-1).params;
  assert.equal(entry[1], secondReviewer.id);
  assert.equal(entry[2], "REGISTERED");
  assert.deepEqual(entry[4], { transactionHash: txHash, requestedBy: reviewer.id, confirmedBy: secondReviewer.id });
});

test("a reverted or replaced registration stays approved and is reported as a conflict", async () => {
  for (const [outcome, action, message] of [
    [{ outcome: "reverted", hash: txHash }, "REGISTRATION_REVERTED", "Registry rejected the registration transaction"],
    [{ outcome: "replaced", hash: txHash, replacementHash: "0x" + "cd".repeat(32) }, "REGISTRATION_REPLACED",
      "Signer nonce consumed by another transaction, retry"],
  ]) {
    const { db, starting, audits } = fakeDb([twoPhases(stored(approvedRecord), stored(approvedRecord, raw))]);
    await assert.rejects(service(db, fakeChain({ outcome })).register(applicationId, reviewer), { status: 409, message });
    assert.deepEqual(audits(), ["REGISTRATION_PREPARED", action]);
    const saved = starting("UPDATE sender_applications SET name_assessment").at(0).params;
    assert.equal(saved[3], "APPROVED_PENDING_CHAIN");
    assert.equal(starting("INSERT INTO sender_application_audit").at(-1).params[4].replacementHash, outcome.replacementHash);
  }
});

test("a registration attempt that changed meanwhile is not recorded", async () => {
  const { db, starting, audits } = fakeDb([twoPhases(stored(approvedRecord), stored(approvedRecord, "0xanother"))]);
  await assert.rejects(service(db).register(applicationId, reviewer), { status: 409, message: "Registration attempt changed, retry" });
  assert.equal(starting("UPDATE sender_applications SET name_assessment").length, 0);
  assert.deepEqual(audits(), ["REGISTRATION_PREPARED"]);
});

test("a registration another request already recorded is not recorded twice", async () => {
  const active = stored({ ...approvedRecord, status: "ACTIVE", chainTxHash: txHash });
  const { db, audits } = fakeDb([twoPhases(stored(approvedRecord), active)]);
  assert.equal((await service(db).register(applicationId, reviewer)).status, "ACTIVE");
  assert.deepEqual(audits(), ["REGISTRATION_PREPARED"]);
});
