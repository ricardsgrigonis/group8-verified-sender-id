import { expect, test } from "@playwright/test";
import { actAs, actorRow, connect, goInApp, lv, pasteToken } from "../support/browser.ts";
import { tokens } from "../support/tokens.ts";

// B1: choosing who you act as on "Darbojas kā" (/loma).

const fieldError = (page: import("@playwright/test").Page, actor: string) => page.locator(`#token-${actor}-error`);

test("@smoke all four actors connect with their own tokens and can be switched", async ({ page }) => {
  await connect(page, ["applicant-a", "applicant-b", "reviewer-a", "reviewer-b"]);
  await expect(actorRow(page, "applicant-a")).toContainText(lv.session.connected);
  await actAs(page, "applicant-a");
  await expect(actorRow(page, "reviewer-b")).toContainText(lv.session.connected);
});

test("@smoke a malformed, unknown, other actor's or other role's token is refused", async ({ page }) => {
  const review = tokens().review;
  await page.goto("/loma");

  await pasteToken(page, "applicant-a", "not a token");
  await expect(fieldError(page, "applicant-a")).toHaveText(lv.session.errors.FORMAT);

  await pasteToken(page, "applicant-a", "0".repeat(64));
  await expect(fieldError(page, "applicant-a")).toHaveText(lv.session.errors.INVALID);

  // Same role, another actor: accepted before review fix 1, refused now.
  await pasteToken(page, "applicant-a", review["applicant-b"]);
  await expect(fieldError(page, "applicant-a")).toHaveText(lv.session.errors.WRONG_ACTOR);

  await pasteToken(page, "applicant-a", review["reviewer-a"]);
  await expect(fieldError(page, "applicant-a")).toHaveText(lv.session.errors.WRONG_ROLE);

  await expect(actorRow(page, "applicant-a")).toContainText(lv.session.notConnected);
});

test("@smoke a reload forgets every token", async ({ page }) => {
  await connect(page, ["applicant-a", "reviewer-a"]);
  await page.reload();
  await expect(actorRow(page, "applicant-a")).toContainText(lv.session.notConnected);
  await expect(actorRow(page, "reviewer-a")).toContainText(lv.session.notConnected);
});

test("@smoke a role's page without that role asks to choose one", async ({ page }) => {
  await page.goto("/verificetajs/rinda");
  await expect(page.getByRole("heading", { name: lv.session.required })).toBeVisible();

  // With an applicant connected, a reviewer page still asks for a reviewer.
  await connect(page, ["applicant-a"]);
  await goInApp(page, "/verificetajs/rinda");
  await expect(page.getByRole("heading", { name: lv.session.required })).toBeVisible();
});
