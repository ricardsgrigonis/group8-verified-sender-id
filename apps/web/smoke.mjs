/**
 * Live smoke test for the M3 web container in the Docker lab.
 *
 * Confirms that the Latvian interface is served with its security headers,
 * that /api reaches the real NestJS service, that unauthenticated reads are
 * refused, and that no synthetic lab token is embedded in any file the
 * browser downloads. Secret values are compared in memory and never printed.
 */
import { readFile } from "node:fs/promises";

const WEB_URL = (process.env.WEB_URL ?? "http://web:8080").replace(/\/$/, "");
const SECRET_FILES = (process.env.SECRET_FILES ?? "").split(",").filter(Boolean);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function get(path, init) {
  const response = await fetch(`${WEB_URL}${path}`, { redirect: "manual", ...init });
  return { response, text: await response.text() };
}

function collectStrings(value, out) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => collectStrings(v, out));
  return out;
}

async function loadSecrets() {
  const values = [];
  for (const file of SECRET_FILES) {
    collectStrings(JSON.parse(await readFile(file, "utf8")), values);
  }
  // Tokens are long random strings; ignore short labels such as role names.
  return values.filter((v) => v.length >= 20);
}

async function main() {
  const health = await get("/healthz");
  assert(health.response.status === 200, `web /healthz returned ${health.response.status}`);

  const index = await get("/");
  assert(index.response.status === 200, `index returned ${index.response.status}`);
  assert(/<html lang="lv">/.test(index.text), "index.html must declare lang=\"lv\"");
  assert(index.text.includes("<title>Trusted Sender Names</title>"), "page title missing");
  const csp = index.response.headers.get("content-security-policy") ?? "";
  assert(csp.includes("script-src 'self'") && csp.includes("frame-ancestors 'none'"),
    "Content-Security-Policy header missing or weakened");
  assert(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(index.text), "inline scripts would be blocked by the CSP");

  const assetPaths = [...index.text.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  assert(assetPaths.some((p) => p.endsWith(".js")), "no JavaScript bundle referenced from index.html");
  const served = [index.text];
  for (const path of assetPaths) {
    const asset = await get(path);
    assert(asset.response.status === 200, `${path} returned ${asset.response.status}`);
    served.push(asset.text);
  }
  assert(served.some((text) => text.includes("API ir pieejams")),
    "Latvian interface text not found in the bundle");

  const route = await get("/pieteikumi");
  assert(route.response.status === 200 && route.text.includes('lang="lv"'),
    "client-side route did not fall back to index.html");

  const ready = await get("/api/readyz");
  assert(ready.response.status === 200, `/api/readyz returned ${ready.response.status}`);
  assert(JSON.parse(ready.text).status === "ready", "NestJS did not report ready through the proxy");

  const anonymous = await get("/api/applications/00000000-0000-4000-8000-000000000000");
  assert(anonymous.response.status === 401,
    `unauthenticated application read returned ${anonymous.response.status}, expected 401`);

  const secrets = await loadSecrets();
  assert(secrets.length > 0, "no synthetic tokens loaded; mount the lab token files");
  const leaked = secrets.filter((secret) => served.some((text) => text.includes(secret)));
  assert(leaked.length === 0, `${leaked.length} lab token(s) found in browser-served files`);

  console.log("PASS: M3 Latvian web interface, security headers and same-origin API proxy.");
  console.log(`  ${assetPaths.length} bundle file(s) served; NestJS ready via /api; anonymous reads refused (401).`);
  console.log(`  None of the ${secrets.length} synthetic lab tokens appear in browser-served files.`);
}

main().catch((error) => {
  console.error("FAIL: M3 web smoke:", error?.message ?? error);
  process.exitCode = 1;
});
