import { defineConfig, devices } from "@playwright/test";
import { baseURL } from "./support/env.ts";

/**
 * Tests run against a running sandbox (compose.sandbox.yaml) at baseURL.
 * run.mjs starts one, saves its tokens and then runs Playwright; see README.md.
 *
 * One worker: several tests sign chain transactions with the single verifier
 * key, and the API allows only one unconfirmed verifier transaction at a time.
 */
export default defineConfig({
  globalSetup: "./support/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  // Registration waits for a block, and operators copy changes every few seconds.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  // On GitHub Actions, failures also show as annotations on the pull request.
  reporter: process.env.GITHUB_ACTIONS
    ? [["github"], ["list"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    { name: "api", testDir: "./api" },
    { name: "browser", testDir: "./browser", use: { ...devices["Desktop Chrome"] } },
  ],
});
