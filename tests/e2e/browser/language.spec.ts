import { expect, test } from "@playwright/test";
import { en } from "../../../apps/web/src/i18n/en.ts";
import { goInApp, lv } from "../support/browser.ts";

// B11: the LV | EN switch in the top bar.

test("the interface switches language everywhere and keeps the choice", async ({ page }) => {
  await page.goto("/loma");
  await expect(page.getByRole("heading", { name: lv.session.title })).toBeVisible();

  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.getByRole("button", { name: "EN", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: en.session.title })).toBeVisible();

  for (const [path, title] of [
    ["/operatori/kopijas", en.snapshots.title],
    ["/operatori/sms", en.sms.title],
    ["/verificetajs/rinda", en.session.required],
  ] as const) {
    await goInApp(page, path);
    await expect(page.getByRole("heading", { name: title }).first(), path).toBeVisible();
  }

  // The choice survives a reload; switching back works the same way.
  await page.reload();
  await expect(page.getByRole("heading", { name: en.session.required })).toBeVisible();
  await page.getByRole("button", { name: "LV", exact: true }).click();
  await expect(page.getByRole("heading", { name: lv.session.required })).toBeVisible();
});
