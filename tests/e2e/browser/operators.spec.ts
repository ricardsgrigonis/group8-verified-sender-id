import { expect, test } from "@playwright/test";
import { activeName, waitForOperators } from "../support/api.ts";
import { goInApp, lv, saveSmsKeys } from "../support/browser.ts";
import { seededSender } from "../support/tokens.ts";

// B7 (demonstration action D): each operator's registry copy, side by side.

test("the copies are fresh, and only the seeded name has an SMS company", async ({ page, request }) => {
  const { canonical } = await activeName(request);
  await waitForOperators(request, canonical);
  const t = lv.snapshots;

  await page.goto("/operatori/kopijas");
  const cards = page.locator(".operator-card");
  await expect(cards).toHaveCount(3);
  for (const operator of ["LMT", "Tele2", "Bite"]) {
    await expect(cards.filter({ hasText: operator })).toContainText(t.fresh);
  }

  const filter = page.locator("#snapshot-filter");
  const row = (name: string) => page.locator("tbody tr", { hasText: name.toUpperCase() });

  await filter.fill(seededSender());
  await expect(row(seededSender())).toContainText("Academic demo aggregator A");

  // A name registered through review has no SMS company until a verifier allows one.
  await filter.fill(canonical);
  await expect(row(canonical).locator("td").last()).toHaveText(t.noAggregators);
  await expect(row(canonical).getByText(t.statuses.ACTIVE)).toHaveCount(3);
});

// B8 (demonstration action E): one simulated SMS, decided by all three operators.

test("an SMS check shows each operator's decision and reason", async ({ page }) => {
  const t = lv.sms;
  await saveSmsKeys(page);
  await goInApp(page, "/operatori/sms");

  const cards = page.locator(".decision-card");
  async function send(sender: string, aggregator: string, client: string) {
    await page.locator("#sms-sender").fill(sender);
    await page.locator("#sms-aggregator").selectOption(aggregator);
    await page.locator("#sms-client").selectOption(client);
    await page.getByRole("button", { name: t.send }).click();
  }
  async function expectAll(action: string, reason: keyof typeof t.reasons) {
    await expect(cards).toHaveCount(3);
    for (const operator of ["LMT", "Tele2", "Bite"]) {
      const card = cards.filter({ hasText: operator });
      await expect(card).toContainText(action);
      await expect(card).toContainText(t.reasons[reason]);
    }
  }

  await send(seededSender(), "aggregatorA", "clientGood");
  await expectAll(t.allow, "ALLOWED");
  await send(seededSender(), "aggregatorA", "clientOther");
  await expectAll(t.block, "CLIENT_NOT_AUTHORISED");
  await send(seededSender(), "aggregatorB", "clientGood");
  await expectAll(t.block, "AGGREGATOR_NOT_AUTHORISED");
  await send("SWEDBANK", "aggregatorA", "clientGood");
  await expectAll(t.block, "SENDER_NOT_REGISTERED");

  // Every check is kept in the page's log, newest first.
  const log = page.locator("section.panel", { has: page.getByRole("heading", { name: t.log }) });
  await expect(log.locator("tbody tr")).toHaveCount(4);
});
