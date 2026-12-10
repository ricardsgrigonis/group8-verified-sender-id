import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { activeName } from "../support/api.ts";
import { connect, goInApp, saveSmsKeys } from "../support/browser.ts";

// B12: automated accessibility checks (axe) on the main screens. Only serious
// and critical findings fail the test; the rest are listed in its output.
// Soft assertions: every screen is checked before the test reports failure.

async function check(page: Page, screen: string) {
  await expect(page.getByRole("heading").first()).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  for (const violation of results.violations) {
    console.log(`[axe] ${screen}: ${violation.impact} ${violation.id} (${violation.nodes.length}) ${violation.help}`);
    for (const node of violation.nodes) {
      // For colour contrast, axe reports the colours and the ratio it measured.
      const data = node.any[0]?.data as { fgColor?: string; bgColor?: string; contrastRatio?: number; expectedContrastRatio?: string } | undefined;
      const colours = data?.contrastRatio ? ` ${data.fgColor} on ${data.bgColor}: ${data.contrastRatio} (needs ${data.expectedContrastRatio})` : "";
      console.log(`[axe]   ${node.target.join(" ")}${colours}`);
    }
  }
  expect.soft(
    blocking.map((v) => `${v.id}: ${v.help} — ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`),
    screen,
  ).toEqual([]);
}

test("the main screens have no serious accessibility problems", async ({ page, request }) => {
  const { id } = await activeName(request);
  await page.goto("/");
  await check(page, "overview");
  await connect(page, ["applicant-a", "reviewer-a"]);
  await check(page, "Darbojas kā (/loma)");

  for (const [path, screen] of [
    ["/verificetajs/rinda", "reviewer queue"],
    [`/verificetajs/pieteikumi/${id}`, "application, reviewer view"],
    ["/operatori/kopijas", "registry copies"],
  ] as const) {
    await goInApp(page, path);
    await check(page, screen);
  }

  await saveSmsKeys(page);
  await goInApp(page, "/operatori/sms");
  await check(page, "SMS check");
});
