import { expect, test } from "@playwright/test";
import { activeName, DEMO_AGGREGATOR_IDS } from "../support/api.ts";
import { connect, goInApp, lv, pasteSmsKey, smsRow } from "../support/browser.ts";
import { tokens } from "../support/tokens.ts";

// B6: the verifier's "SMS uzņēmumi ar atļauju" panel on an active name.

const A = DEMO_AGGREGATOR_IDS.aggregatorA;
const t = lv.aggregators;

test("a verifier allows and withdraws an SMS company, and the operators follow", async ({ page, request }) => {
  const { id, canonical } = await activeName(request);
  await connect(page, ["reviewer-a"]);
  await goInApp(page, `/verificetajs/pieteikumi/${id}`);

  const panel = page.locator("section.panel", { has: page.getByRole("heading", { name: t.title }) });
  const rowA = panel.locator("tr", { hasText: "Academic demo aggregator A" });
  const history = page.locator("section.panel", { has: page.getByRole("heading", { name: lv.detail.history.title }) });
  await expect(rowA).toContainText(t.states.off);

  await rowA.locator(`#aggregator-reason-${A}`).fill("E2E: contract with the SMS company checked");
  await rowA.getByRole("button", { name: t.allow }).click();
  await expect(rowA).toContainText(t.states.on, { timeout: 60_000 });
  await expect(rowA.getByText(t.done)).toBeVisible();
  await expect(history).toContainText(lv.application.actions.AGGREGATOR_AUTHORISED);

  // Every operator's copy lists the company once its sync worker catches up.
  await goInApp(page, "/operatori/kopijas");
  await page.locator("#snapshot-filter").fill(canonical);
  const copyRow = page.locator("tbody tr", { hasText: canonical.toUpperCase() });
  await expect(copyRow).toContainText("Academic demo aggregator A", { timeout: 45_000 });
  await expect(copyRow).not.toHaveClass(/row-differs/, { timeout: 45_000 });

  // Aggregator A is now allowed for a name where no client account has
  // permission. Whose key a client key is does not depend on that: each is
  // still accepted in its own row and refused in the other's.
  const sms = tokens().sms;
  await goInApp(page, "/loma");
  await pasteSmsKey(page, "clientOther", sms.clientGood);
  await expect(page.locator("#sms-clientOther-error")).toHaveText(lv.smsParticipants.errors.SWAPPED);
  for (const row of ["clientGood", "clientOther"] as const) {
    await pasteSmsKey(page, row, sms[row]);
    await expect(smsRow(page, row)).toContainText(lv.session.connected);
  }

  await goInApp(page, `/verificetajs/pieteikumi/${id}`);
  await rowA.locator(`#aggregator-reason-${A}`).fill("E2E: contract ended");
  await rowA.getByRole("button", { name: t.withdraw }).click();
  await expect(rowA).toContainText(t.states.off, { timeout: 60_000 });
  await expect(history).toContainText(lv.application.actions.AGGREGATOR_UNAUTHORISED);
});
