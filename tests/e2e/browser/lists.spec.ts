import { expect, test, type Page } from "@playwright/test";
import { as, json, submit } from "../support/api.ts";
import { connect, goInApp, lv } from "../support/browser.ts";
import { uniqueSenderId } from "../support/names.ts";

const refresh = (page: Page) => page.getByRole("button", { name: lv.detail.refresh });

// B9 (review fix 3): a list longer than one page stays complete while it refreshes.

test("a new application does not push one out of, or repeat one in, a long list", async ({ page, request }) => {
  // 26 new applications: one more than a page. Newest first, so the first
  // page shows names[25]..names[1] and names[0] needs "load more".
  const names: string[] = [];
  for (let i = 0; i < 26; i++) {
    names.push(uniqueSenderId("LST"));
    await submit(request, names[i]!, "applicant-b");
  }
  await connect(page, ["applicant-b"]);
  await goInApp(page, "/pieteicejs/pieteikumi");

  const rows = page.locator("tbody tr");
  const shown = async () => (await rows.locator("td:first-child").allInnerTexts()).map((text) => text.trim());
  await expect(rows).toHaveCount(25);
  await expect(rows.first()).toContainText(names[25]!);

  await page.getByRole("button", { name: lv.myApplications.loadMore }).click();
  await expect(rows.filter({ hasText: names[0]! })).toHaveCount(1);
  const before = (await shown()).length;

  // Before the fix, refreshing only the first page lost names[1] (pushed past
  // the first page but before the second page's start).
  const newest = uniqueSenderId("LST");
  await submit(request, newest, "applicant-b");
  await refresh(page).click();
  await expect(rows.first()).toContainText(newest);
  const after = await shown();
  for (const name of [names[0]!, names[1]!, names[24]!]) expect(after, name).toContain(name);
  expect(new Set(after).size, "no application shown twice").toBe(after.length);
  expect(after.length).toBeGreaterThanOrEqual(Math.min(before + 1, 50));
});

// B10: an application's history keeps up after "load more".

test("a long history loads its next page and still shows new entries", async ({ page, request }) => {
  const application = await submit(request, uniqueSenderId());
  const path = `/applications/${application.id}`;
  const reviewer = as(request, "reviewer-a");
  for (let check = 0; check < 51; check++) {
    await json(await reviewer.post(`${path}/verification`, { evidenceRef: "fixture:demo-a" }), 201);
  }

  await connect(page, ["reviewer-a"]);
  await goInApp(page, `/verificetajs/pieteikumi/${application.id}`);
  const history = page.locator("section.panel", { has: page.getByRole("heading", { name: lv.detail.history.title }) });
  const count = history.locator(".panel-meta");
  await expect(count).toHaveText("50");

  await history.getByRole("button", { name: lv.detail.history.loadMore }).click();
  await expect(count).toHaveText("52");
  await expect(history.getByRole("button", { name: lv.detail.history.loadMore })).toHaveCount(0);

  // Before the fix, entries after the loaded pages never appeared.
  await json(await reviewer.post(`${path}/verification`, { evidenceRef: "fixture:demo-b" }), 201);
  await refresh(page).click();
  await expect(count).toHaveText("53");
});
