import { expect, test } from "@playwright/test";
import { actAs, connect, goInApp, lv, statusTag } from "../support/browser.ts";
import { uniqueSenderId } from "../support/names.ts";

// B3 (demonstration action A): an applicant applies for a name, a verifier
// checks the company, approves it and registers it on the chain.

test("@smoke a name goes from the applicant's form to active on the chain", async ({ page }) => {
  const senderId = uniqueSenderId();
  const statuses = lv.application.statuses;
  await connect(page, ["reviewer-a", "applicant-a"]);

  // Applicant: submit.
  await goInApp(page, "/pieteicejs/jauns");
  await page.locator("#sender-id").fill(senderId);
  await page.getByRole("button", { name: lv.newApplication.submit }).click();
  await expect(page.getByText(lv.detail.submittedBanner)).toBeVisible();
  await expect(statusTag(page)).toContainText(statuses.SUBMITTED);
  const id = page.url().split("/").pop()!;

  // Verifier: company check, then approval.
  await actAs(page, "reviewer-a");
  await goInApp(page, `/verificetajs/pieteikumi/${id}`);
  await expect(page.getByRole("heading", { name: senderId })).toBeVisible();
  await page.getByRole("button", { name: lv.review.kyb.run }).click();
  await expect(statusTag(page)).toContainText(statuses.UNDER_REVIEW);

  const decision = lv.review.decision;
  await page.locator("label.segment", { hasText: decision.approve }).click();
  await page.locator("#decision-reason").fill("E2E: company and rights checked");
  await page.getByRole("button", { name: `${decision.submit}: ${decision.approve}` }).click();
  await expect(statusTag(page)).toContainText(statuses.APPROVED_PENDING_CHAIN);

  // Verifier: registration on the chain.
  await page.getByRole("button", { name: lv.review.registration.run }).click();
  await expect(statusTag(page)).toContainText(statuses.ACTIVE, { timeout: 60_000 });
  await expect(page.getByText(lv.review.registration.done)).toBeVisible();

  // Applicant: the same application is active for them too.
  await actAs(page, "applicant-a");
  await goInApp(page, `/pieteicejs/pieteikumi/${id}`);
  await expect(statusTag(page)).toContainText(statuses.ACTIVE);
});
