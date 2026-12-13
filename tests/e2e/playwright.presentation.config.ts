import { defineConfig, devices } from "@playwright/test";
import { baseURL } from "./support/env.ts";

// A separate config keeps presentation captures out of ordinary E2E and CI.
export default defineConfig({
  globalSetup: "./support/global-setup.ts",
  testDir: "./presentation",
  testMatch: "**/*.spec.ts",
  outputDir: "./presentation-work/test-results",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 8 * 60_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});
