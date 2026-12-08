import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const api = process.env.M2_API_URL ?? "http://127.0.0.1:13001";
const tokens = JSON.parse(readFileSync(process.env.M2_TEST_TOKENS_FILE ?? "/test/tokens.json", "utf8"));
const applicant = "applicant-a";
const other = "applicant-b";
const reviewer = "reviewer-a";
const independent = "reviewer-b";
const name = () => "M2" + randomBytes(4).toString("hex");
const post = (path, actor, body, status = 201) => request(path, actor, body, status);
const get = (path, actor, status = 200) => request(path, actor, undefined, status);
const path = (id, suffix = "") => "/applications/" + id + suffix;

async function request(pathname, actor, body, expected) {
  const response = await fetch(api + pathname, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(actor ? { Authorization: "Bearer " + tokens[actor] } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (body === undefined && response.ok) assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  const payload = await response.json();
  assert.equal(response.status, expected, `${pathname} ${JSON.stringify(payload)}`);
  return payload;
}

const submit = (senderId, actor = applicant) => post("/applications", actor, { senderId });
const verify = (id, actor = reviewer, evidenceRef = "fixture:demo-a") =>
  post(path(id, "/verification"), actor, { evidenceRef });
const approve = (id, actor = reviewer, status = 201, rightsEvidenceReviewed = false) => post(
  path(id, "/decision"), actor, { decision: "APPROVE", reason: "Synthetic evidence reviewed", rightsEvidenceReviewed }, status,
);
const reject = (id, actor = reviewer, reason = "Missing representation evidence") =>
  post(path(id, "/decision"), actor, { decision: "REJECT", reason });
const appeal = (id, actor = applicant, status = 201) =>
  post(path(id, "/appeal"), actor, { explanation: "Please consider the new synthetic evidence" }, status);
const register = (id, status = 201) => post(path(id, "/registration"), independent, {}, status);

await post("/applications", null, { senderId: name() }, 401);
await post("/applications", reviewer, { senderId: name() }, 403);
await post("/applications", applicant, { senderId: "ábc" }, 400);
const original = await submit(name());
assert.equal(original.canonicalSenderId, original.requestedSenderId.toLowerCase());
await get(path(original.id), other, 404);
await post(path(original.id, "/verification"), applicant, { evidenceRef: "fixture:demo-a" }, 403);
await post(path(original.id, "/decision"), reviewer, { decision: "REJECT", reason: "bad\u0000text" }, 400);
await post(path(original.id, "/verification"), reviewer, { evidenceRef: "fixture:unknown" }, 400);
assert.equal((await get(path(original.id), applicant)).application.status, "SUBMITTED");
await register(original.id, 409);
await approve(original.id, reviewer, 409);
const failed = await verify(original.id, reviewer, "fixture:demo-b");
assert.equal(failed.mockKybStatus, "FAILED");
await approve(original.id, reviewer, 409);
const inactive = await verify(original.id, reviewer, "fixture:inactive");
assert.equal(inactive.mockKybStatus, "FAILED");
const { history: verificationHistory } = await get(path(original.id), reviewer);
const checks = verificationHistory.filter(entry => entry.action === "MOCK_KYB_CHECKED");
const wrongOrganisation = checks.find(check => check.details.evidenceRef === "fixture:demo-b");
assert.equal(wrongOrganisation.details.businessVerified, false);
assert.equal(wrongOrganisation.details.representationVerified, false);
const inactiveBusiness = checks.find(check => check.details.evidenceRef === "fixture:inactive");
assert.equal(inactiveBusiness.details.businessVerified, false);
assert.equal(inactiveBusiness.details.representationVerified, true);
const checked = await verify(original.id);
assert.equal(checked.mockKybStatus, "VERIFIED");
const approved = await approve(original.id);
assert.equal(approved.status, "APPROVED_PENDING_CHAIN");
assert.equal(approved.chainTxHash, null);
const active = await register(original.id);
assert.equal(active.status, "ACTIVE");
assert.match(active.chainTxHash, /^0x[0-9a-f]{64}$/);
assert.equal((await register(original.id)).chainTxHash, active.chainTxHash);
const duplicate = await submit(original.requestedSenderId.toUpperCase(), other);
assert.equal(duplicate.nameAssessment.result, "RESERVED");
await verify(duplicate.id, reviewer, "fixture:demo-b");
await approve(duplicate.id, reviewer, 409);

// These fixed demo names can be registered permanently on a reused lab chain,
// for example during a browser demonstration. The assessment then correctly
// reports ALREADY_REGISTERED instead of the review flag. A fresh lab, such as
// CI, still requires the review flag.
function assertReviewFlag(application, flag) {
  const { result, reasons } = application.nameAssessment;
  if (result === "RESERVED") {
    assert.deepEqual(reasons, ["ALREADY_REGISTERED"]);
    console.log(`  note: ${application.canonicalSenderId} is already registered on this lab chain; ${flag} not re-checked`);
    return;
  }
  assert.ok(reasons.includes(flag), `${application.canonicalSenderId}: expected ${flag}, got ${JSON.stringify(reasons)}`);
}

const lookalike = await submit("Swedbnk");
assertReviewFlag(lookalike, "LOOKALIKE");
assertReviewFlag(await submit("CSDD"), "PROTECTED_NAME");
assertReviewFlag(await submit("CSDD-LV"), "BRAND_VARIANT");
await verify(lookalike.id);
await approve(lookalike.id, reviewer, 409);
await reject(lookalike.id);
await post(path(lookalike.id, "/appeal"), applicant, { explanation: "bad\ud800text" }, 400);
await appeal(lookalike.id, other, 404);
await appeal(lookalike.id);
await appeal(lookalike.id, applicant, 409);
await approve(lookalike.id, reviewer, 409, true);
const upheld = await reject(lookalike.id, independent, "Naming rights were not substantiated");
assert.equal(upheld.appeal.outcome, "UPHELD");
await register(lookalike.id, 409);

const successful = await submit(name());
await reject(successful.id);
await appeal(successful.id);
await approve(successful.id, independent, 409);
await verify(successful.id, independent);
const overturned = await approve(successful.id, independent);
assert.equal(overturned.appeal.outcome, "OVERTURNED");
assert.equal(overturned.chainTxHash, null);
assert.equal((await register(successful.id)).status, "ACTIVE");
const { history } = await get(path(successful.id), applicant);
assert.equal(history.find((entry) => entry.action === "REJECTED").record.decisionReason, "Missing representation evidence");
assert.equal(history.find((entry) => entry.action === "APPROVED").actor_id, independent);

const contested = await submit(name());
await reject(contested.id);
await appeal(contested.id);
await verify(contested.id, independent);
const competitor = await submit(contested.requestedSenderId.toUpperCase(), other);
await verify(competitor.id, reviewer, "fixture:demo-b");
await approve(competitor.id);
await approve(contested.id, independent, 409);
await register(competitor.id);
await approve(contested.id, independent, 409);
await register(contested.id, 409);
assert.equal((await get(path(contested.id), applicant)).application.status, "APPEALED");
// Repeated checks append audit evidence. Follow the cursor across the page boundary.
const paged = await submit(name());
for (let i = 0; i < 50; i++) await verify(paged.id);
const firstPage = await get(path(paged.id), applicant);
assert.equal(firstPage.history.length, 50);
assert.equal(firstPage.history[49].sequence, firstPage.nextHistoryCursor);
const nextPage = await get(path(paged.id, "?after=" + firstPage.nextHistoryCursor), applicant);
assert.equal(nextPage.history.length, 1);
assert.ok(BigInt(nextPage.history[0].sequence) > BigInt(firstPage.nextHistoryCursor));
assert.equal(nextPage.nextHistoryCursor, null);
await get(path(paged.id, "?after=9223372036854775808"), applicant, 400);

// Application lists: applicants see only their own submissions; reviewers see all.
const ids = (page) => page.applications.map((item) => item.id);
await get("/applications", null, 401);
const ownList = await get("/applications?limit=100", applicant);
assert.ok(ids(ownList).includes(paged.id) && ids(ownList).includes(original.id));
assert.ok(ownList.applications.every((item) => item.applicantId === applicant));
assert.ok(!ids(ownList).includes(duplicate.id) && !ids(ownList).includes(competitor.id));
const otherList = await get("/applications?limit=100", other);
assert.ok(ids(otherList).includes(duplicate.id) && ids(otherList).includes(competitor.id));
assert.ok(!ids(otherList).includes(original.id));
const activeList = await get("/applications?status=ACTIVE&limit=100", reviewer);
assert.ok(ids(activeList).includes(original.id) && ids(activeList).includes(competitor.id));
assert.ok(activeList.applications.every((item) => item.status === "ACTIVE" && /^0x[0-9a-f]{64}$/.test(item.chainTxHash)));
const queue = await get("/applications?status=SUBMITTED,UNDER_REVIEW,APPEALED&limit=100", independent);
assert.ok(ids(queue).includes(paged.id) && ids(queue).includes(contested.id));
assert.equal(queue.applications.find((item) => item.id === contested.id).appealOutcome, "OPEN");
const upheldItem = (await get("/applications?status=REJECTED&limit=100", reviewer)).applications
  .find((item) => item.id === lookalike.id);
assert.equal(upheldItem.appealOutcome, "UPHELD");
assert.deepEqual(upheldItem.nameAssessment.reasons, ["LOOKALIKE"]);
const firstListPage = await get("/applications?limit=2", reviewer);
assert.equal(firstListPage.applications.length, 2);
assert.equal(typeof firstListPage.nextCursor, "string");
const secondListPage = await get("/applications?limit=2&before=" + firstListPage.nextCursor, reviewer);
assert.ok(secondListPage.applications.length > 0);
assert.ok(!ids(secondListPage).some((id) => ids(firstListPage).includes(id)), "pages must not overlap");
assert.ok(secondListPage.applications[0].createdAt <= firstListPage.applications[1].createdAt);
await get("/applications?status=BOGUS", reviewer, 400);
await get("/applications?limit=0", reviewer, 400);
await get("/applications?before=invalid!", reviewer, 400);
await get("/applications?applicant=applicant-b", applicant, 400);
console.log("PASS: M2 NestJS/PostgreSQL/SenderRegistry approval, appeal, audit and duplicate acceptance.");
