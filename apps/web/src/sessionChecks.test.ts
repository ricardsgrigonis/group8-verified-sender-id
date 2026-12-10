import assert from "node:assert/strict";
import test from "node:test";
import { actorMismatch } from "./sessionChecks.ts";

test("a token is accepted in its own actor's row", () => {
  assert.equal(actorMismatch({ id: "applicant-a", role: "applicant" }, { id: "applicant-a", role: "applicant" }), null);
  assert.equal(actorMismatch({ id: "reviewer-b", role: "reviewer" }, { id: "reviewer-b", role: "reviewer" }), null);
});

test("another actor's token with the same role is refused", () => {
  assert.equal(actorMismatch({ id: "applicant-a", role: "applicant" }, { id: "applicant-b", role: "applicant" }), "WRONG_ACTOR");
  assert.equal(actorMismatch({ id: "reviewer-a", role: "reviewer" }, { id: "reviewer-b", role: "reviewer" }), "WRONG_ACTOR");
});

test("a token of another role is reported as the wrong role", () => {
  assert.equal(actorMismatch({ id: "applicant-a", role: "applicant" }, { id: "reviewer-a", role: "reviewer" }), "WRONG_ROLE");
  assert.equal(actorMismatch({ id: "reviewer-b", role: "reviewer" }, { id: "applicant-b", role: "applicant" }), "WRONG_ROLE");
});
