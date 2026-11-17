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
await register(original.id, 409);
await approve(original.id, reviewer, 409);
const failed = await verify(original.id, reviewer, "fixture:demo-b");
assert.equal(failed.mockKybStatus, "FAILED");
await approve(original.id, reviewer, 409);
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

const lookalike = await submit("Swedbnk");
assert.ok(lookalike.nameAssessment.reasons.includes("LOOKALIKE"));
assert.ok((await submit("CSDD")).nameAssessment.reasons.includes("PROTECTED_NAME"));
assert.ok((await submit("CSDD-LV")).nameAssessment.reasons.includes("BRAND_VARIANT"));
await verify(lookalike.id);
await approve(lookalike.id, reviewer, 409);
await reject(lookalike.id);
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
console.log("PASS: M2 NestJS/PostgreSQL/SenderRegistry approval, appeal, audit and duplicate acceptance.");
