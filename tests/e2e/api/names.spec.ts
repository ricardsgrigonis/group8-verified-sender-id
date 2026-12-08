import { expect, test } from "@playwright/test";
import { activeName, as, json, submit } from "../support/api.ts";

// A5: the Sender ID profile the contract enforces, checked by the API first.

const valid = ["AB1", "1A2", "AB-C1", "AB C1", "ABCDEFGHIJ1"];
const invalid: unknown[] = [
  "AB",            // 2 characters
  "ABCDEFGHIJKL",  // 12 characters
  "-AB1", "AB1-",  // must start and end with a letter or digit
  "AB_1", "ĀBC1",  // only ASCII letters, digits, space and hyphen
  "123",           // needs a letter
  "", 123, null,
];

test("names that fit the profile are accepted in their canonical lower-case form", async ({ request }) => {
  for (const senderId of valid) {
    const application = await submit(request, senderId);
    expect(application.requestedSenderId, senderId).toBe(senderId);
    expect(application.canonicalSenderId, senderId).toBe(senderId.toLowerCase());
  }
});

test("names outside the profile are refused", async ({ request }) => {
  for (const senderId of invalid) {
    const response = await as(request, "applicant-a").post("/applications", { senderId });
    expect(response.status(), JSON.stringify(senderId)).toBe(400);
  }
});

// A7: upper and lower case are the same name, and the chain decides.

test("a name already on the chain cannot be taken again in another case", async ({ request }) => {
  const { senderId } = await activeName(request);
  const duplicate = await submit(request, senderId.toLowerCase(), "applicant-b");
  expect(duplicate.nameAssessment).toEqual({
    canonicalSenderId: senderId.toLowerCase(), result: "RESERVED", reasons: ["ALREADY_REGISTERED"],
  });

  // Even with demo-b's own company check passed, approval is refused.
  const reviewer = as(request, "reviewer-a");
  const path = `/applications/${duplicate.id}`;
  expect((await json(await reviewer.post(`${path}/verification`, { evidenceRef: "fixture:demo-b" }), 201)).mockKybStatus)
    .toBe("VERIFIED");
  expect((await reviewer.post(`${path}/decision`, { decision: "APPROVE", reason: "E2E" })).status()).toBe(409);
});

// A8: names close to protected brands are flagged for a person to decide.
// These fixed names are only submitted, never approved: an approval would
// reserve them for good on this sandbox.

test("protected names, look-alikes and brand variants are flagged for review", async ({ request }) => {
  for (const [senderId, reason] of [
    ["CSDD", "PROTECTED_NAME"],
    ["Swedbnk", "LOOKALIKE"],
    ["CSDD-LV", "BRAND_VARIANT"],
    ["SwedbankLV", "BRAND_VARIANT"],
  ]) {
    const application = await submit(request, senderId);
    expect(application.nameAssessment, senderId).toEqual({
      canonicalSenderId: senderId.toLowerCase(), result: "REVIEW_REQUIRED", reasons: [reason],
    });
  }
});
