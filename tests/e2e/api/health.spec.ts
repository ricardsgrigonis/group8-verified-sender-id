import { expect, test } from "@playwright/test";
import { json } from "../support/api.ts";

// A1: every published route answers, through the one proxy address.

test("@smoke the proxy, web server, API and gateway all answer", async ({ request }) => {
  const proxy = await request.get("/healthz");
  expect(proxy.status()).toBe(200);
  expect(await proxy.text()).toBe("ok");

  expect(await json(await request.get("/api/healthz"), 200)).toMatchObject({ status: "ok" });
  // readyz runs a database query, so this also proves PostgreSQL is reachable.
  expect(await json(await request.get("/api/readyz"), 200)).toEqual({ status: "ready" });
  expect(await json(await request.get("/gateway/healthz"), 200)).toMatchObject({ status: "ok" });

  const paths = await request.get("/sandbox");
  expect(paths.status()).toBe(200);
  expect(await paths.text()).toContain("Trusted Sender Names sandbox");
});

test("@smoke the app's own routes load the app, a missing file is 404", async ({ request }) => {
  for (const route of ["/", "/loma", "/verificetajs/rinda", "/pieteicejs/pieteikumi"]) {
    const page = await request.get(route);
    expect(page.status(), route).toBe(200);
    expect(page.headers()["content-type"], route).toContain("text/html");
    expect(await page.text(), route).toContain('<div id="root">');
  }
  expect((await request.get("/assets/does-not-exist.js")).status()).toBe(404);
});
