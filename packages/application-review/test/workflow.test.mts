import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalizeSenderId, assessSenderName, submitApplication,
  recordMockKyb, decideApplication, appealRejection,
  recordTrustedChainRegistration,
} from "../src/workflow.mts";

const ORG = "0x" + "1".repeat(64);
const TX = "0x" + "a".repeat(64);
const APP = "123e4567-e89b-42d3-a456-426614174000";
const APPEAL = "123e4567-e89b-42d3-a456-426614174001";
const submit = (senderId = "Example", protectedNames: string[] = []) =>
  submitApplication({ id: APP, organisationId: ORG, senderId, protectedNames });
const verify = (application: ReturnType<typeof submitApplication>) =>
  recordMockKyb(application, { result: "VERIFIED", evidenceRef: "fixture:kyb-1" });

test("Sender ID normalization matches ASCII contract rules", () => {
  assert.equal(canonicalizeSenderId("SwedbankLV"), "swedbanklv");
  assert.equal(canonicalizeSenderId("AB-C"), "ab-c");
  for (const invalid of ["AB", "1234", " Leading", "Trailing ", "AB#", "ABC\n", "ābc", "ABCDEFGHIJKL", "", null]) {
    assert.throws(() => canonicalizeSenderId(invalid), /contract profile/);
  }
});
test("case-insensitive registered sender blocks duplicate", () => {
  assert.deepEqual(assessSenderName({senderId:"CSDD",registeredNames:["csdd"]}),
    {canonicalSenderId:"csdd",result:"RESERVED",reasons:["ALREADY_REGISTERED"]});
});
test("protected exact name demands human review", () => {
  const a = assessSenderName({senderId:"Swedbank",protectedNames:["swedbank"]});
  assert.equal(a.result, "REVIEW_REQUIRED");
  assert.ok(a.reasons.includes("PROTECTED_NAME"));
});
test("one-edit look-alike Swedbnk demands review", () => {
  const a = assessSenderName({senderId:"Swedbnk",protectedNames:["Swedbank"]});
  assert.equal(a.result,"REVIEW_REQUIRED");
  assert.ok(a.reasons.includes("LOOKALIKE"));
});
test("longer approved-brand-like suffix is flagged, not auto-blocked", () => {
  const a=assessSenderName({senderId:"SwedbankLV",protectedNames:["Swedbank"]});
  assert.ok(a.reasons.includes("BRAND_VARIANT"));
  assert.equal(a.result,"REVIEW_REQUIRED");
});
test("unrelated new name may proceed to manual KYB and review", () => {
  assert.equal(assessSenderName({senderId:"MyShop",protectedNames:["Swedbank"]}).result,"AVAILABLE");
});
test("a submitted record never activates automatically", () => {
  const a=submit();
  assert.equal(a.status,"SUBMITTED");
  assert.equal(a.mockKybStatus,"PENDING");
  assert.equal(a.chainTxHash,null);
});
test("organisation identity must be a nonzero 32-byte identifier", () => {
  assert.throws(() => submitApplication({id:APP,organisationId:"0x"+"0".repeat(64),senderId:"Example"}), /nonzero/);
});
test("approval requires mock KYB and always waits for trusted chain receipt", () => {
  const a=submit();
  assert.throws(() => decideApplication(a,{reviewerId:"reviewer-a",decision:"APPROVE",reason:"Valid"}),/KYB/);
  const kyb=verify(a);
  const approved=decideApplication(kyb,{reviewerId:"reviewer-a",decision:"APPROVE",reason:"Verified fixture"});
  assert.equal(approved.status,"APPROVED_PENDING_CHAIN");
  assert.equal(approved.chainTxHash,null);
  assert.equal(a.status,"SUBMITTED");
});
test("protected or deceptive name cannot be silently auto-approved", () => {
  const a=verify(submit("Swedbnk",["Swedbank"]));
  assert.throws(() => decideApplication(a,{reviewerId:"reviewer-a",decision:"APPROVE",reason:"Pass"}),/rights review/);
  const approved=decideApplication(a,{reviewerId:"reviewer-a",decision:"APPROVE",reason:"Verified rights evidence",rightsEvidenceReviewed:true});
  assert.equal(approved.status,"APPROVED_PENDING_CHAIN");
});
test("registered sender cannot be approved even with verified KYB", () => {
  const a=verify(submitApplication({id:APP,organisationId:ORG,senderId:"CSDD",registeredNames:["csdd"]}));
  assert.throws(() => decideApplication(a,{reviewerId:"reviewer-a",decision:"APPROVE",reason:"Pass",rightsEvidenceReviewed:true}),/Already registered/);
});
test("failed mock KYB can be rejected with a reason", () => {
  const a=recordMockKyb(submit(),{result:"FAILED",evidenceRef:"fixture:failed"});
  const rejected=decideApplication(a,{reviewerId:"reviewer-a",decision:"REJECT",reason:"Representative not verified"});
  assert.equal(rejected.status,"REJECTED");
  assert.equal(rejected.decisionReason,"Representative not verified");
});
test("appeal can be rechecked by a distinct reviewer", () => {
  const rejected=decideApplication(submit(),{reviewerId:"reviewer-a",decision:"REJECT",reason:"Missing proof"});
  const appealed=appealRejection(rejected,{id:APPEAL,explanation:"New mock evidence"});
  assert.equal(appealed.status,"APPEALED");
  assert.throws(() => decideApplication(appealed,{reviewerId:"reviewer-a",decision:"REJECT",reason:"still missing"}),/different reviewer/);
  const verified=verify(appealed);
  const approved=decideApplication(verified,{reviewerId:"reviewer-b",decision:"APPROVE",reason:"New evidence accepted"});
  assert.equal(approved.appeal?.outcome,"OVERTURNED");
  assert.equal(approved.appeal?.decidedBy,"reviewer-b");
  assert.equal(approved.status,"APPROVED_PENDING_CHAIN");
});
test("appeal cannot bypass registered-name uniqueness", () => {
  const original=submitApplication({id:APP,organisationId:ORG,senderId:"CSDD",registeredNames:["csdd"]});
  const rejected=decideApplication(original,{reviewerId:"reviewer-a",decision:"REJECT",reason:"Already reserved"});
  const appealed=verify(appealRejection(rejected,{id:APPEAL,explanation:"Try again"}));
  assert.throws(() => decideApplication(appealed,{reviewerId:"reviewer-b",decision:"APPROVE",reason:"Appealed",rightsEvidenceReviewed:true}),/Already registered/);
});
test("duplicate appeal and approval after rejection are blocked", () => {
  const rejected=decideApplication(submit(),{reviewerId:"reviewer-a",decision:"REJECT",reason:"Missing proof"});
  const appealed=appealRejection(rejected,{id:APPEAL,explanation:"Review"});
  assert.throws(() => appealRejection(appealed,{id:APPEAL,explanation:"Duplicate"}),/unappealed/);
  assert.throws(() => decideApplication(rejected,{reviewerId:"reviewer-b",decision:"APPROVE",reason:"bypass"}),/awaiting/);
});
test("a reviewer cannot directly activate or forge chain confirmation", () => {
  const a=verify(submit());
  assert.throws(() => recordTrustedChainRegistration(a,{transactionHash:TX,canonicalSenderId:"Example"}),/approval/);
  const approved=decideApplication(a,{reviewerId:"reviewer-a",decision:"APPROVE",reason:"KYB verified"});
  assert.throws(() => recordTrustedChainRegistration(approved,{transactionHash:"invalid",canonicalSenderId:"Example"}),/transaction hash/);
  assert.throws(() => recordTrustedChainRegistration(approved,{transactionHash:TX,canonicalSenderId:"Another"}),/does not match/);
  const active=recordTrustedChainRegistration(approved,{transactionHash:TX,canonicalSenderId:"EXAMPLE"});
  assert.equal(active.status,"ACTIVE");
  assert.equal(active.chainTxHash,TX);
});

test("an appeal decision needs an open appeal matching the original rejection", () => {
  const rejection = decideApplication(verify(submit()), {
    reviewerId: "reviewer-a", decision: "REJECT", reason: "Missing rights",
  });
  const appealed = appealRejection(rejection, { id: APPEAL, explanation: "New evidence" });
  const decide = (record: typeof appealed) => decideApplication(record, {
    reviewerId: "reviewer-b", decision: "APPROVE", reason: "Reviewed evidence",
  });
  assert.throws(() => decide({ ...appealed, appeal: null }), /consistent open appeal/);
  assert.throws(() => decide({ ...appealed, lastReviewerId: "reviewer-c" }), /consistent open appeal/);
  assert.throws(() => decide({ ...appealed, appeal: {
    ...appealed.appeal!, outcome: "UPHELD", decidedBy: "reviewer-c",
  } }), /consistent open appeal/);
});

test("stored review text supports supplementary characters and rejects invalid PostgreSQL text", () => {
  const reject = (reason: string) => decideApplication(submit(), {
    reviewerId: "reviewer-a", decision: "REJECT", reason,
  });
  assert.equal(reject("Valid 📨").decisionReason, "Valid 📨");
  for (const reason of ["A\u0000B", "A\ud800B", "A\udfffB"]) {
    assert.throws(() => reject(reason), /cannot be stored/);
  }
});
