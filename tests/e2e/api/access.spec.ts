import { expect, test } from "@playwright/test";
import { as, json, submit } from "../support/api.ts";
import { uniqueSenderId } from "../support/names.ts";

// A4: who may see and do what in the application review API.

let applicationId: string;

test.beforeAll(async ({ request }) => {
  applicationId = (await submit(request, uniqueSenderId(), "applicant-a")).id;
});

test("@smoke without a token nothing is readable or writable", async ({ request }) => {
  expect((await request.get("/api/applications")).status()).toBe(401);
  expect((await request.get(`/api/applications/${applicationId}`)).status()).toBe(401);
  expect((await request.post("/api/applications", { data: { senderId: uniqueSenderId() } })).status()).toBe(401);
});

test("@smoke each role is limited to its own actions", async ({ request }) => {
  // An applicant cannot review, and a reviewer cannot apply.
  const applicantReviewing = await as(request, "applicant-a").post(`/applications/${applicationId}/decision`, {
    decision: "APPROVE", reason: "Approving my own application",
  });
  expect(applicantReviewing.status()).toBe(403);
  const reviewerApplying = await as(request, "reviewer-a").post("/applications", { senderId: uniqueSenderId() });
  expect(reviewerApplying.status()).toBe(403);
});

test("@smoke an applicant sees only their own applications", async ({ request }) => {
  // Another applicant's application looks absent, not forbidden.
  expect((await as(request, "applicant-b").get(`/applications/${applicationId}`)).status()).toBe(404);
  await json(await as(request, "applicant-a").get(`/applications/${applicationId}`), 200);

  const own = await json(await as(request, "applicant-a").get("/applications?limit=100"), 200);
  expect(own.applications.map((a: any) => a.id)).toContain(applicationId);
  expect(own.applications.every((a: any) => a.applicantId === "applicant-a")).toBe(true);

  const other = await json(await as(request, "applicant-b").get("/applications?limit=100"), 200);
  expect(other.applications.map((a: any) => a.id)).not.toContain(applicationId);

  const reviewer = await json(await as(request, "reviewer-a").get("/applications?limit=100"), 200);
  expect(reviewer.applications.map((a: any) => a.id)).toContain(applicationId);
});
