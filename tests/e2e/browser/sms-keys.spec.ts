import { expect, test, type Page } from "@playwright/test";
import { lv, pasteSmsKey, smsRow } from "../support/browser.ts";
import { tokens, type SmsKey } from "../support/tokens.ts";

// B2: "SMS dalībnieki" on /loma. Every key looks alike, so a key in the wrong
// row is refused with the reason.

const error = (page: Page, row: SmsKey) => page.locator(`#sms-${row}-error`);
const errors = lv.smsParticipants.errors;

test("each SMS key is accepted only in its own row", async ({ page }) => {
  const sms = tokens().sms;
  await page.goto("/loma");

  // A client key is checked against its own account and needs no aggregator
  // key first; an aggregator key is not a client key.
  await pasteSmsKey(page, "clientGood", sms.aggregatorA);
  await expect(error(page, "clientGood")).toHaveText(errors.NOT_CLIENT);

  // A and B are both valid aggregator keys: swapped, they are refused (review fix 2).
  await pasteSmsKey(page, "aggregatorA", sms.aggregatorB);
  await expect(error(page, "aggregatorA")).toHaveText(errors.OTHER_AGGREGATOR);
  await pasteSmsKey(page, "aggregatorA", sms.clientGood);
  await expect(error(page, "aggregatorA")).toHaveText(errors.NOT_AGGREGATOR);
  await pasteSmsKey(page, "aggregatorA", "short");
  await expect(error(page, "aggregatorA")).toHaveText(errors.FORMAT);

  await pasteSmsKey(page, "aggregatorA", sms.aggregatorA);
  await expect(smsRow(page, "aggregatorA")).toContainText(lv.session.connected);

  // A key already saved in another row, and client keys swapped.
  await pasteSmsKey(page, "aggregatorB", sms.aggregatorA);
  await expect(error(page, "aggregatorB")).toHaveText(errors.DUPLICATE);
  await pasteSmsKey(page, "clientGood", sms.clientOther);
  await expect(error(page, "clientGood")).toHaveText(errors.SWAPPED);

  for (const row of ["aggregatorB", "clientGood", "clientOther"] as const) {
    await pasteSmsKey(page, row, sms[row]);
    await expect(smsRow(page, row)).toContainText(lv.session.connected);
  }
});
