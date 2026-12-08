import { expect, type Page } from "@playwright/test";
import { lv } from "../../../apps/web/src/i18n/lv.ts";
import { tokens, type Actor } from "./tokens.ts";

/**
 * The interface's own Latvian text, so a reworded label changes the tests too
 * instead of breaking them.
 */
export { lv };

/**
 * Moves inside the app like its own links do. The tokens live only in the
 * tab's memory, so page.goto() (a reload) would log everyone out.
 */
export async function goInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState(null, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

export function actorRow(page: Page, actor: Actor) {
  return page.locator("tr", { has: page.getByRole("cell", { name: actor, exact: true }) });
}

/** Pastes a token into an actor's row on /loma and submits it. */
export async function pasteToken(page: Page, actor: Actor, token: string): Promise<void> {
  await page.locator(`#token-${actor}`).fill(token);
  await actorRow(page, actor).getByRole("button", { name: lv.session.connect }).click();
}

/**
 * Opens the app on /loma and connects these actors with their own tokens.
 * The last one connected is the active actor.
 */
export async function connect(page: Page, actors: Actor[]): Promise<void> {
  await page.goto("/loma");
  for (const actor of actors) {
    await pasteToken(page, actor, tokens().review[actor]);
    await expect(actorRow(page, actor)).toContainText(lv.session.active);
  }
}

/** Switches the active actor with "Izmantot", as a person demonstrating would. */
export async function actAs(page: Page, actor: Actor): Promise<void> {
  await goInApp(page, "/loma");
  await actorRow(page, actor).getByRole("button", { name: lv.session.use }).click();
  await expect(actorRow(page, actor)).toContainText(lv.session.active);
}

/** The status tag in the application page's header. */
export function statusTag(page: Page) {
  return page.locator(".status-tag").first();
}
