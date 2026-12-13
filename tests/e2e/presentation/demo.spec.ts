import { expect, test, type Page, type APIRequestContext } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { en } from "../../../apps/web/src/i18n/en.ts";
import { actorRow, connect, goInApp, saveSmsKeys, statusTag } from "../support/browser.ts";
import { uniqueSenderId } from "../support/names.ts";
import { seededSender } from "../support/tokens.ts";
import { json, smsCheck, waitForOperators, OPERATORS } from "../support/api.ts";
import { initialise, screenshot, hold, clip, combine, output } from "./capture.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const project = process.env.E2E_PROJECT ?? "tsr-e2e";
const compose = ["compose", "-p", project, "-f", "compose.sandbox.yaml"];
const env = { ...process.env, SANDBOX_HTTP_PORT: process.env.E2E_PORT ?? "18080",
  SANDBOX_CHAIN_PREFIX: process.env.E2E_CHAIN_PREFIX ?? "172.29.190" };
const revocation = ["--profile", "tools", "run", "--rm", "revocation"];
const dc = (...args: string[]) => execFileSync("docker", [...compose, ...args],
  { cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

async function useReviewer(page: Page) {
  await goInApp(page, "/loma");
  await actorRow(page, "reviewer-a").getByRole("button", { name: en.session.use }).click();
  await expect(actorRow(page, "reviewer-a")).toContainText(en.session.active);
}

async function sms(page: Page, sender: string, client: string) {
  await page.locator("#sms-sender").fill(sender);
  await page.locator("#sms-aggregator").selectOption("aggregatorA");
  await page.locator("#sms-client").selectOption(client);
  await page.getByRole("button", { name: en.sms.send }).click();
}

type Reason = keyof typeof en.sms.reasons;
type Reasons = Record<(typeof OPERATORS)[number], Reason>;
function same(reason: Reason): Reasons { return { LMT: reason, Tele2: reason, Bite: reason }; }

async function expectDecisions(page: Page, reasons: Reasons) {
  const cards = page.locator(".decision-card");
  await expect(cards).toHaveCount(3);
  for (const operator of OPERATORS) {
    const card = cards.filter({ hasText: operator });
    const reason = reasons[operator];
    await expect(card).toContainText(reason === "ALLOWED" ? en.sms.allow : en.sms.block);
    await expect(card).toContainText(en.sms.reasons[reason]);
  }
}

async function waitDecisions(request: APIRequestContext, sender: string, reasons: Reasons, timeout: number) {
  await expect.poll(async () => {
    const results = await Promise.all(OPERATORS.map(async operator => {
      const response = await smsCheck(request, "api", operator, { senderId: sender },
        { aggregator: "aggregatorA", client: "clientGood" });
      return (await json(response, 200)).reason;
    }));
    return results;
  }, { timeout, intervals: [500, 1000] }).toEqual(OPERATORS.map(op => reasons[op]));
}

test("capture the registration, client decision and revocation evidence", async ({ page, request }) => {
  // Refuse to stop a developer's operator worker. This suite is for the
  // disposable E2E sandbox, not an existing academic demonstration.
  if (project !== "tsr-e2e") throw Error("Presentation captures require the default tsr-e2e project");
  initialise();
  // The existing helpers use Latvian labels. Connect all actors and keys
  // before changing language; no capture is running on the role page.
  await connect(page, ["reviewer-a", "applicant-a"]);
  await saveSmsKeys(page);
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.getByRole("button", { name: "EN", exact: true })).toHaveAttribute("aria-pressed", "true");
  const sender = uniqueSenderId("DEMO", 9);
  const status = en.application.statuses;
  await goInApp(page, "/pieteicejs/jauns");
  await expect(page.getByRole("heading", { name: en.newApplication.title })).toBeVisible();

  await clip(page, "slide-04-01-application", async () => {
    await hold(page, 1800);
    await page.locator("#sender-id").fill(sender);
    await hold(page, 3200);
    await page.getByRole("button", { name: en.newApplication.submit }).click();
    await expect(page.getByText(en.detail.submittedBanner)).toBeVisible();
    await expect(statusTag(page)).toContainText(status.SUBMITTED);
    await screenshot(page, "slide-04-01-submitted");
    await hold(page, 4000);
  });
  const id = page.url().split("/").pop()!;
  await useReviewer(page); // Outside capture.
  await goInApp(page, "/verificetajs/pieteikumi/" + id);
  await expect(page.getByRole("heading", { name: sender })).toBeVisible();
  await clip(page, "slide-04-02-verification", async () => {
    const check = page.getByRole("button", { name: en.review.kyb.run });
    await check.scrollIntoViewIfNeeded();
    await hold(page, 2200);
    await page.locator("#kyb-evidence").selectOption("fixture:demo-a");
    await check.click();
    await expect(statusTag(page)).toContainText(status.UNDER_REVIEW);
    await screenshot(page, "slide-04-02-company-check");
    await hold(page, 4000);
    const d = en.review.decision;
    await page.locator("label.segment", { hasText: d.approve }).click();
    await page.locator("#decision-reason").fill("Synthetic company and naming rights checked");
    await hold(page, 2500);
    await page.getByRole("button", { name: d.submit + ": " + d.approve }).click();
    await expect(statusTag(page)).toContainText(status.APPROVED_PENDING_CHAIN);
    const register = page.getByRole("button", { name: en.review.registration.run });
    await register.scrollIntoViewIfNeeded();
    await screenshot(page, "slide-04-03-approved-pending-chain");
    await hold(page, 4000);
    await register.click();
    await expect(statusTag(page)).toContainText(status.ACTIVE, { timeout: 60_000 });
    await expect(page.getByText(en.review.registration.done)).toBeVisible();
    await page.getByText(en.review.registration.done).scrollIntoViewIfNeeded();
    await screenshot(page, "slide-04-04-active-transaction");
    await hold(page, 5000);
  });
  await waitForOperators(request, sender.toLowerCase());
  await goInApp(page, "/operatori/kopijas");
  await page.locator("#snapshot-filter").fill(sender);
  await expect(page.locator("tbody tr", { hasText: sender }).getByText(en.snapshots.statuses.ACTIVE)).toHaveCount(3);
  await screenshot(page, "slide-04-05-registry-copies");

  const seeded = seededSender();
  await goInApp(page, "/operatori/sms");
  await expect(page.getByRole("heading", { name: en.sms.title })).toBeVisible();
  await clip(page, "slide-04-03-sms", async () => {
    await hold(page, 1800);
    await sms(page, seeded, "clientGood");
    await expectDecisions(page, same("ALLOWED"));
    await screenshot(page, "slide-04-06-sms-allow");
    await hold(page, 8000);
    // Keep the sender and aggregator unchanged; switch only the client.
    await page.locator("#sms-client").selectOption("clientOther");
    await hold(page, 2200);
    await page.getByRole("button", { name: en.sms.send }).click();
    await expectDecisions(page, same("CLIENT_NOT_AUTHORISED"));
    await screenshot(page, "slide-04-07-sms-block");
    await hold(page, 8000);
  }, "SMS test uses a separate preconfigured sender");
  combine(["slide-04-01-application", "slide-04-02-verification", "slide-04-03-sms"]);

  // Slide 5: use the existing real-chain revocation tool. Its separate
  // test name has a matching client grant, so the same UI can show decisions.
  const prepared = dc(...revocation, "prepare");
  const revSender = prepared.match(/PASS: separate active revocation-test sender ([A-Z0-9]+) authorised/)?.[1];
  if (!revSender) throw Error("Revocation preparation did not report the sender");
  await sms(page, revSender, "clientGood");
  await expectDecisions(page, same("ALLOWED"));
  await screenshot(page, "slide-05-00-before-revocation");
  let revokeLog = "", recoverLog = "";
  dc("stop", "sync-tele2");
  const child = spawn("docker", [...compose, ...revocation, "revoke"], { cwd: root, env });
  child.stdout.on("data", chunk => { revokeLog += chunk.toString(); });
  child.stderr.on("data", chunk => { process.stderr.write(chunk); });
  const finished = new Promise<number>(resolve => {
    child.once("error", () => resolve(-1));
    child.once("close", code => resolve(code ?? -1));
  });
  try {
    const lagging: Reasons = { LMT: "SENDER_REVOKED", Tele2: "ALLOWED", Bite: "SENDER_REVOKED" };
    await waitDecisions(request, revSender, lagging, 45_000);
    await sms(page, revSender, "clientGood");
    await expectDecisions(page, lagging);
    await screenshot(page, "slide-05-01-tele2-lagging-allow");
    const stale: Reasons = { LMT: "SENDER_REVOKED", Tele2: "SNAPSHOT_STALE", Bite: "SENDER_REVOKED" };
    await waitDecisions(request, revSender, stale, 95_000);
    await sms(page, revSender, "clientGood");
    await expectDecisions(page, stale);
    await screenshot(page, "slide-05-02-tele2-stale-block");
    expect(await finished).toBe(0);
    await goInApp(page, "/operatori/kopijas");
    await page.locator("#snapshot-filter").fill(revSender);
    await expect(page.locator(".operator-card").filter({ hasText: "Tele2" })).toContainText(en.snapshots.stale);
    await screenshot(page, "slide-05-03-registry-divergence");
  } finally {
    // Even on a capture/assertion failure, let the existing stage finish
    // and restart the worker. Never leave the stopped service behind.
    await finished;
    dc("start", "sync-tele2");
  }
  recoverLog = dc(...revocation, "recover");
  await waitDecisions(request, revSender, same("SENDER_REVOKED"), 120_000);
  await goInApp(page, "/operatori/sms");
  await sms(page, revSender, "clientGood");
  await expectDecisions(page, same("SENDER_REVOKED"));
  await screenshot(page, "slide-05-04-tele2-recovered-block");
  // Allowlist only decision evidence; never export tokens, traces or raw logs.
  const evidence = [prepared, revokeLog, recoverLog].join("\n").split("\n")
    .filter(line => /^\s*(?:PASS:|(?:LMT|Tele2|Bite)(?: stopped| resumed)?: (?:ALLOW|BLOCK|temporarily ALLOW))/.test(line));
  writeFileSync(resolve(output, "slide-05-revocation-evidence.txt"), evidence.join("\n") + "\n");
});
