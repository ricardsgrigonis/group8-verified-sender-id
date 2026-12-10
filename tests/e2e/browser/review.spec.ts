import { expect, test } from "@playwright/test";
import { activeName } from "../support/api.ts";
import { actAs, connect, goInApp, lv, statusTag } from "../support/browser.ts";

const decision = lv.review.decision;

/** Submits a name on the applicant's form and returns the new application's ID. */
async function apply(page: import("@playwright/test").Page, senderId: string): Promise<string> {
  await goInApp(page, "/pieteicejs/jauns");
  await page.locator("#sender-id").fill(senderId);
  await page.getByRole("button", { name: lv.newApplication.submit }).click();
  await expect(page.getByText(lv.detail.submittedBanner)).toBeVisible();
  return page.url().split("/").pop()!;
}

// B4 (demonstration action B): a name on the chain cannot be taken again.

test("a name already on the chain is shown as taken and cannot be approved", async ({ page, request }) => {
  const { senderId } = await activeName(request);
  await connect(page, ["reviewer-a", "applicant-b"]);

  const id = await apply(page, senderId.toLowerCase());
  await expect(page.getByText(lv.application.assessment.RESERVED).first()).toBeVisible();
  await expect(page.getByText(lv.application.risks.ALREADY_REGISTERED).first()).toBeVisible();

  // Even after demo-b's own company check passes, approval is blocked.
  await actAs(page, "reviewer-a");
  await goInApp(page, `/verificetajs/pieteikumi/${id}`);
  await page.locator("#kyb-evidence").selectOption("fixture:demo-b");
  await page.getByRole("button", { name: lv.review.kyb.run }).click();
  await expect(statusTag(page)).toContainText(lv.application.statuses.UNDER_REVIEW);
  await page.locator("label.segment", { hasText: decision.approve }).click();
  await expect(page.getByText(decision.reserved)).toBeVisible();
  await page.locator("#decision-reason").fill("Trying anyway");
  await expect(page.getByRole("button", { name: `${decision.submit}: ${decision.approve}` })).toBeDisabled();
});

// B5 (demonstration action C): a look-alike is flagged, rejected, appealed,
// and the appeal is decided by another verifier. Swedbnk is only ever
// rejected here, never approved.

test("a look-alike is rejected, appealed and decided by a second verifier", async ({ page }) => {
  await connect(page, ["reviewer-b", "reviewer-a", "applicant-a"]);
  const id = await apply(page, "Swedbnk");
  await expect(page.getByText(lv.application.risks.LOOKALIKE).first()).toBeVisible();

  // reviewer-a rejects.
  await actAs(page, "reviewer-a");
  await goInApp(page, `/verificetajs/pieteikumi/${id}`);
  await page.getByRole("button", { name: lv.review.kyb.run }).click();
  await expect(statusTag(page)).toContainText(lv.application.statuses.UNDER_REVIEW);
  const decisionForm = page.locator(".decision-form");
  const warning = decisionForm.getByText(lv.application.risks.LOOKALIKE, { exact: true });
  await expect(warning).toBeVisible();
  await decisionForm.locator("label.segment", { hasText: decision.approve }).click();
  await page.locator("#decision-reason").fill("Rights to the name not shown");
  await expect(warning).toBeVisible();
  await expect(decisionForm.getByRole("checkbox")).not.toBeChecked();
  await expect(decisionForm.getByRole("button", { name: `${decision.submit}: ${decision.approve}` })).toBeDisabled();
  await decisionForm.locator("label.segment", { hasText: decision.reject }).click();
  await page.getByRole("button", { name: `${decision.submit}: ${decision.reject}` }).click();
  await expect(statusTag(page)).toContainText(lv.application.statuses.REJECTED);

  // The applicant appeals.
  await actAs(page, "applicant-a");
  await goInApp(page, `/pieteicejs/pieteikumi/${id}`);
  await page.locator("#appeal-text").fill("We hold the rights to this name");
  await page.getByRole("button", { name: lv.detail.appeal.submit }).click();
  await expect(page.getByText(lv.detail.appealedBanner)).toBeVisible();
  await expect(statusTag(page)).toContainText(lv.application.statuses.APPEALED);

  // reviewer-a may not decide it; reviewer-b upholds the rejection.
  await actAs(page, "reviewer-a");
  await goInApp(page, `/verificetajs/pieteikumi/${id}`);
  await expect(page.getByText(decision.sameReviewer("reviewer-a"))).toBeVisible();

  await actAs(page, "reviewer-b");
  await goInApp(page, `/verificetajs/pieteikumi/${id}`);
  await page.locator("#decision-reason").fill("Still no evidence of rights");
  await page.getByRole("button", { name: `${decision.submit}: ${decision.reject}` }).click();
  await expect(statusTag(page)).toContainText(lv.application.statuses.REJECTED);

  await actAs(page, "applicant-a");
  await goInApp(page, `/pieteicejs/pieteikumi/${id}`);
  await expect(page.getByText(lv.application.appealOutcomes.UPHELD).first()).toBeVisible();
});
