import { expect, test } from "@playwright/test";
import { connect, goInApp, saveSmsKeys } from "../support/browser.ts";
import { tokens } from "../support/tokens.ts";

// B13: tokens stay in the tab's memory only, and the page's Content Security
// Policy blocks nothing the interface itself needs.

test("no token is stored in the browser, and the security policy blocks nothing", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /Content Security Policy|Refused to/i.test(message.text())) problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));

  await connect(page, ["applicant-a", "applicant-b", "reviewer-a", "reviewer-b"]);
  await saveSmsKeys(page);
  // The app polls every few seconds, so the network never goes quiet; wait
  // for each screen's heading, then give its first requests a moment.
  for (const path of ["/", "/pieteicejs/pieteikumi", "/verificetajs/rinda", "/operatori/kopijas", "/operatori/sms"]) {
    await goInApp(page, path);
    await expect(page.getByRole("heading").first()).toBeVisible();
    await page.waitForTimeout(1_000);
  }

  const stored = await page.evaluate(() => ({
    cookies: document.cookie,
    values: [
      ...Object.keys(localStorage).map((key) => localStorage.getItem(key) ?? ""),
      ...Object.keys(sessionStorage).map((key) => sessionStorage.getItem(key) ?? ""),
    ].join("\n"),
  }));
  expect(stored.cookies).toBe("");
  const secrets = [...Object.values(tokens().review), tokens().sms.aggregatorA, tokens().sms.aggregatorB,
    tokens().sms.clientGood, tokens().sms.clientOther];
  for (const secret of secrets) expect(stored.values.includes(secret), "a token in browser storage").toBe(false);
  expect(problems).toEqual([]);
});
