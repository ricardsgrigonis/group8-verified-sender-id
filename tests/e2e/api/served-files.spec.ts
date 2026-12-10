import { expect, test } from "@playwright/test";
import { tokens } from "../support/tokens.ts";

// Keys are typed in at runtime on /loma. Nothing the browser downloads may
// contain one: not the page, nor any script or stylesheet it links.

test("no sandbox key is in any file the web server serves", async ({ request }) => {
  const page = await request.get("/");
  expect(page.status()).toBe(200);
  const html = await page.text();

  const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((match) => match[1]);
  expect(assets.length, "scripts and stylesheets linked from the page").toBeGreaterThan(0);

  const served = [html];
  for (const asset of assets) {
    const response = await request.get(asset);
    expect(response.status(), asset).toBe(200);
    served.push(await response.text());
  }

  const { review, sms } = tokens();
  const keys = { ...review, aggregatorA: sms.aggregatorA, aggregatorB: sms.aggregatorB, clientGood: sms.clientGood, clientOther: sms.clientOther };
  // The message names the key, never its value.
  for (const [name, key] of Object.entries(keys)) {
    expect(served.some((text) => text.includes(key)), `the ${name} key in a served file`).toBe(false);
  }
});
