import { expect, test } from "@playwright/test";
import { as, json, register, submit } from "../support/api.ts";
import { uniqueSenderId } from "../support/names.ts";

// A6: one name from submission to an active registration on the chain.

test("@smoke a name goes from submission through review to the chain", async ({ request }) => {
  const senderId = uniqueSenderId();
  const reviewer = as(request, "reviewer-a");

  const submitted = await submit(request, senderId);
  expect(submitted).toMatchObject({
    requestedSenderId: senderId,
    canonicalSenderId: senderId.toLowerCase(),
    status: "SUBMITTED",
    nameAssessment: { result: "AVAILABLE", reasons: [] },
    chainTxHash: null,
  });
  const path = `/applications/${submitted.id}`;

  // The synthetic company check fails for another company's evidence and for
  // a closed company, and passes for the applicant's own active company.
  const otherCompany = await json(await reviewer.post(`${path}/verification`, { evidenceRef: "fixture:demo-b" }), 201);
  expect(otherCompany.mockKybStatus).toBe("FAILED");
  const closed = await json(await reviewer.post(`${path}/verification`, { evidenceRef: "fixture:inactive" }), 201);
  expect(closed.mockKybStatus).toBe("FAILED");
  const verified = await json(await reviewer.post(`${path}/verification`, { evidenceRef: "fixture:demo-a" }), 201);
  expect(verified).toMatchObject({ mockKybStatus: "VERIFIED", status: "UNDER_REVIEW" });

  // Approval alone does not activate the name.
  const approved = await json(await reviewer.post(`${path}/decision`, { decision: "APPROVE", reason: "E2E: checked" }), 201);
  expect(approved).toMatchObject({ status: "APPROVED_PENDING_CHAIN", chainTxHash: null, lastReviewerId: "reviewer-a" });

  const active = await register(request, submitted.id);
  expect(active.status).toBe("ACTIVE");
  expect(active.chainTxHash).toMatch(/^0x[0-9a-f]{64}$/);

  // Registering again changes nothing and returns the same transaction.
  expect((await register(request, submitted.id)).chainTxHash).toBe(active.chainTxHash);

  // The applicant sees the active name and the full history.
  const detail = await json(await as(request, "applicant-a").get(path), 200);
  expect(detail.application.status).toBe("ACTIVE");
  expect(detail.history.map((entry: any) => entry.action)).toEqual([
    "SUBMITTED", "MOCK_KYB_CHECKED", "MOCK_KYB_CHECKED", "MOCK_KYB_CHECKED",
    "APPROVED", "REGISTRATION_PREPARED", "REGISTERED",
  ]);
});
