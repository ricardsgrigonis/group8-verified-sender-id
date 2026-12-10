import { existsSync } from "node:fs";
import { baseURL, tokensFile } from "./env.ts";

/** Fails early with a clear message instead of every test timing out. */
export default async function globalSetup(): Promise<void> {
  if (!existsSync(tokensFile)) {
    throw new Error(`No tokens at ${tokensFile}. Start the tests with "node run.mjs" (see tests/e2e/README.md).`);
  }
  let ready = false;
  try {
    const response = await fetch(new URL("/api/readyz", baseURL), { signal: AbortSignal.timeout(10_000) });
    ready = response.ok;
  } catch {
    ready = false;
  }
  if (!ready) throw new Error(`The sandbox at ${baseURL} is not ready (/api/readyz). Start it with "node run.mjs".`);
}
