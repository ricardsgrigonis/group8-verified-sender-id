/**
 * Starts the test sandbox and runs the Playwright tests against it.
 *
 *   node run.mjs            start the sandbox if needed (an "up" that changes
 *                           nothing when it already runs), then test
 *   node run.mjs --fresh    remove it first: new chain, database and tokens,
 *                           and rebuild the images
 *   node run.mjs --down     remove it after the tests
 *
 * Every other argument goes to Playwright, for example --project=api,
 * --grep @smoke, --headed or --ui.
 *
 * The test sandbox is its own Compose project (tsr-e2e) with its own port and
 * chain subnet, so it runs next to a developer's sandbox without touching it.
 * Override with E2E_PROJECT, E2E_PORT and E2E_CHAIN_PREFIX.
 *
 * Plain Node, so it runs the same on Windows, macOS and Linux.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const project = process.env.E2E_PROJECT ?? "tsr-e2e";
const port = process.env.E2E_PORT ?? "18080";
const chainPrefix = process.env.E2E_CHAIN_PREFIX ?? "172.29.190";
const tokensFile = join(here, ".auth", "tokens.json");

const args = process.argv.slice(2);
const fresh = args.includes("--fresh");
const down = args.includes("--down");
// "--" is what `pnpm e2e -- --grep x` may pass through; it is not for Playwright.
const playwrightArgs = args.filter((arg) => !["--fresh", "--down", "--"].includes(arg));

// The developer sandbox keeps state someone may still need.
if ((fresh || down) && project === "trusted-sender-sandbox") {
  console.error("Refusing --fresh/--down on the developer sandbox (trusted-sender-sandbox). Use the default tsr-e2e project.");
  process.exit(2);
}

const env = { ...process.env, SANDBOX_HTTP_PORT: port, SANDBOX_CHAIN_PREFIX: chainPrefix };
const compose = (...rest) => ["compose", "-p", project, "-f", join(repo, "compose.sandbox.yaml"), ...rest];
// "down" with the tools profile also removes leftover `tokens` containers;
// `run tokens` names that service, which enables its profile by itself.
const composeWithTools = (...rest) => compose("--profile", "tools", ...rest);

function docker(dockerArgs, { capture = false } = {}) {
  const result = spawnSync("docker", dockerArgs, {
    cwd: repo,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`docker ${dockerArgs.join(" ")} failed (${result.status})`);
  return result.stdout;
}

function step(message) {
  console.log(`\n[e2e] ${message}`);
}

let status = 1;
try {
  if (fresh) {
    step(`Removing the ${project} sandbox and its volumes`);
    docker(composeWithTools("down", "--volumes", "--remove-orphans"));
  }

  step(`Starting the ${project} sandbox on http://127.0.0.1:${port} (a first start takes several minutes)`);
  docker(compose("up", "-d", "--wait", "--wait-timeout", "900", ...(fresh ? ["--build"] : [])));

  step("Saving the sandbox's synthetic tokens to .auth/tokens.json");
  const output = docker(compose("run", "--rm", "tokens"), { capture: true });
  const saved = JSON.parse(output.slice(output.indexOf("{")));
  mkdirSync(dirname(tokensFile), { recursive: true });
  writeFileSync(tokensFile, JSON.stringify(saved, null, 2) + "\n", { mode: 0o600 });

  step(`Running Playwright ${playwrightArgs.join(" ")}`.trimEnd());
  const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
  const run = spawnSync(process.execPath, [cli, "test", ...playwrightArgs], {
    cwd: here,
    stdio: "inherit",
    env: { ...process.env, E2E_BASE_URL: `http://127.0.0.1:${port}`, E2E_TOKENS_FILE: tokensFile, E2E_PROJECT: project },
  });
  status = run.status ?? 1;
} catch (error) {
  console.error(`[e2e] ${error.message}`);
}

if (status !== 0) {
  // The services' side of a failure, next to Playwright's traces.
  try {
    mkdirSync(join(here, "test-results"), { recursive: true });
    writeFileSync(join(here, "test-results", "sandbox.log"), docker(compose("logs", "--no-color", "--timestamps"), { capture: true }));
    console.log("[e2e] Container logs saved to test-results/sandbox.log");
  } catch (error) {
    console.error(`[e2e] Could not save container logs: ${error.message}`);
  }
}

if (down) {
  step(`Removing the ${project} sandbox`);
  try {
    docker(composeWithTools("down", "--volumes", "--remove-orphans"));
  } catch (error) {
    console.error(`[e2e] ${error.message}`);
  }
}

process.exit(status);
