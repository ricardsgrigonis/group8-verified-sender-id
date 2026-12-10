import { expect, test } from "@playwright/test";
import { as, json, submit } from "../support/api.ts";
import { uniqueSenderId } from "../support/names.ts";

// A9: a rejection can be appealed once, and another verifier decides it.

/** A new application rejected by reviewer-a after a passed company check. */
async function rejected(request: Parameters<typeof submit>[0]) {
  const application = await submit(request, uniqueSenderId());
  const path = `/applications/${application.id}`;
  const reviewer = as(request, "reviewer-a");
  await json(await reviewer.post(`${path}/verification`, { evidenceRef: "fixture:demo-a" }), 201);
  const result = await json(await reviewer.post(`${path}/decision`, { decision: "REJECT", reason: "Rights not shown" }), 201);
  expect(result.status).toBe("REJECTED");
  return path;
}

test("an appeal is decided by another verifier, who can uphold the rejection", async ({ request }) => {
  const path = await rejected(request);

  const appealed = await json(await as(request, "applicant-a").post(`${path}/appeal`, { explanation: "We own the brand" }), 201);
  expect(appealed).toMatchObject({
    status: "APPEALED",
    appeal: { explanation: "We own the brand", originalReviewerId: "reviewer-a", decidedBy: null, outcome: "OPEN" },
  });
  // Only once, and only by the applicant who applied.
  expect((await as(request, "applicant-a").post(`${path}/appeal`, { explanation: "Again" })).status()).toBe(409);
  expect((await as(request, "applicant-b").post(`${path}/appeal`, { explanation: "Not mine" })).status()).toBe(404);

  // The verifier who rejected cannot decide the appeal.
  const same = await as(request, "reviewer-a").post(`${path}/decision`, { decision: "APPROVE", reason: "Changed my mind" });
  expect(same.status()).toBe(409);

  const upheld = await json(await as(request, "reviewer-b").post(`${path}/decision`, { decision: "REJECT", reason: "Still no rights" }), 201);
  expect(upheld).toMatchObject({ status: "REJECTED", appeal: { decidedBy: "reviewer-b", outcome: "UPHELD" }, chainTxHash: null });
});

test("an appeal that overturns the rejection approves, but does not activate the name", async ({ request }) => {
  const path = await rejected(request);
  await json(await as(request, "applicant-a").post(`${path}/appeal`, { explanation: "Here are our rights" }), 201);

  const overturned = await json(await as(request, "reviewer-b").post(`${path}/decision`, { decision: "APPROVE", reason: "Rights shown" }), 201);
  expect(overturned).toMatchObject({
    status: "APPROVED_PENDING_CHAIN",
    appeal: { decidedBy: "reviewer-b", outcome: "OVERTURNED" },
    chainTxHash: null,
  });
});

test("only a rejected application can be appealed", async ({ request }) => {
  const application = await submit(request, uniqueSenderId());
  const response = await as(request, "applicant-a").post(`/applications/${application.id}/appeal`, { explanation: "Too early" });
  expect(response.status()).toBe(409);
});
