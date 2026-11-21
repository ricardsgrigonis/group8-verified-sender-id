import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWebServer } from "./server.mjs";

let root;
let upstream;
let web;
let webUrl;
const seen = [];

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

/** Raw request so that unusual paths are sent exactly as written. */
function raw(method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(`${webUrl}${path}`, { method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), "web-root-"));
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "index.html"), '<!doctype html><html lang="lv"><body>index</body></html>');
  await writeFile(join(root, "assets", "app-abc.js"), "console.log('app');");
  await writeFile(join(tmpdir(), "outside-web-root.txt"), "secret outside root");

  upstream = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
      if (req.url === "/slow") return; // never answers
      res.writeHead(req.url === "/applications" ? 201 : 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": "upstream=1",
        "X-Internal": "hidden",
      });
      res.end(JSON.stringify({ path: req.url }));
    });
  });
  const upstreamPort = await listen(upstream);
  web = createWebServer({
    root,
    upstream: `http://127.0.0.1:${upstreamPort}`,
    timeoutMs: 300,
    maxBodyBytes: 1024,
  });
  webUrl = `http://127.0.0.1:${await listen(web)}`;
});

after(async () => {
  web.closeAllConnections();
  upstream.closeAllConnections();
  await new Promise((r) => web.close(r));
  await new Promise((r) => upstream.close(r));
  await rm(root, { recursive: true, force: true });
  await rm(join(tmpdir(), "outside-web-root.txt"), { force: true });
});

test("serves index.html with security headers and no caching", async () => {
  const res = await raw("GET", "/");
  assert.equal(res.status, 200);
  assert.match(res.body, /lang="lv"/);
  assert.match(res.headers["content-type"], /^text\/html/);
  assert.equal(res.headers["cache-control"], "no-cache");
  assert.match(res.headers["content-security-policy"], /default-src 'self'/);
  assert.match(res.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.equal(res.headers["x-content-type-options"], "nosniff");
  assert.equal(res.headers["referrer-policy"], "no-referrer");
});

test("falls back to index.html for client-side routes", async () => {
  const res = await raw("GET", "/pieteikumi/123");
  assert.equal(res.status, 200);
  assert.match(res.body, /index/);
});

test("serves hashed assets as immutable and keeps missing assets 404", async () => {
  const asset = await raw("GET", "/assets/app-abc.js");
  assert.equal(asset.status, 200);
  assert.match(asset.headers["content-type"], /^text\/javascript/);
  assert.match(asset.headers["cache-control"], /immutable/);
  const missing = await raw("GET", "/assets/missing.js");
  assert.equal(missing.status, 404);
});

test("does not serve files outside the web root", async () => {
  for (const path of ["/../outside-web-root.txt", "/%2e%2e/outside-web-root.txt", "/..%2foutside-web-root.txt"]) {
    const res = await raw("GET", path);
    assert.doesNotMatch(res.body, /secret outside root/, path);
    assert.notEqual(res.status, 500, path);
  }
  assert.equal((await raw("GET", "/%E0%A4%A")).status, 400);
});

test("rejects non-GET methods for static files", async () => {
  const res = await raw("POST", "/");
  assert.equal(res.status, 405);
});

test("reports its own health without contacting the API", async () => {
  const before = seen.length;
  const res = await raw("GET", "/healthz");
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { status: "ok", service: "trusted-sender-web" });
  assert.equal(seen.length, before);
});

test("forwards /api requests without the prefix and only allowed headers", async () => {
  const body = JSON.stringify({ senderId: "DEMO" });
  const res = await raw("POST", "/api/applications", {
    headers: {
      Authorization: "Bearer synthetic-test-token",
      "X-Client-Authorization": "Bearer synthetic-client-token",
      "Content-Type": "application/json",
      Cookie: "session=browser",
      "X-Forwarded-For": "203.0.113.9",
    },
    body,
  });
  assert.equal(res.status, 201);
  assert.deepEqual(JSON.parse(res.body), { path: "/applications" });
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(res.headers["set-cookie"], undefined);
  assert.equal(res.headers["x-internal"], undefined);

  const forwarded = seen.at(-1);
  assert.equal(forwarded.method, "POST");
  assert.equal(forwarded.url, "/applications");
  assert.equal(forwarded.body, body);
  assert.equal(forwarded.headers.authorization, "Bearer synthetic-test-token");
  assert.equal(forwarded.headers["x-client-authorization"], "Bearer synthetic-client-token");
  assert.equal(forwarded.headers["content-type"], "application/json");
  assert.equal(forwarded.headers.cookie, undefined);
  assert.equal(forwarded.headers["x-forwarded-for"], undefined);
});

test("keeps the query string and cannot be pointed at another host", async () => {
  const query = await raw("GET", "/api/applications/abc?after=42");
  assert.deepEqual(JSON.parse(query.body), { path: "/applications/abc?after=42" });
  const before = seen.length;
  const hostile = await raw("GET", "/api//example.com/steal");
  assert.equal(hostile.status, 200);
  assert.equal(seen.length, before + 1, "request still went to the fixed upstream");
  assert.equal(seen.at(-1).url, "//example.com/steal");
});

test("rejects oversized API bodies before contacting the API", async () => {
  const before = seen.length;
  const res = await raw("POST", "/api/applications", {
    headers: { "Content-Type": "application/json" },
    body: "x".repeat(2048),
  });
  assert.equal(res.status, 413);
  assert.equal(seen.length, before);
});

test("rejects unsupported API methods", async () => {
  const res = await raw("DELETE", "/api/applications/abc");
  assert.equal(res.status, 405);
});

test("returns 504 when the API does not answer in time", async () => {
  const res = await raw("GET", "/api/slow");
  assert.equal(res.status, 504);
  assert.deepEqual(JSON.parse(res.body), { error: "UPSTREAM_TIMEOUT" });
});

test("returns 502 when the API is unreachable", async () => {
  const closed = createServer();
  const port = await listen(closed);
  await new Promise((r) => closed.close(r));
  const isolated = createWebServer({ root, upstream: `http://127.0.0.1:${port}`, timeoutMs: 300 });
  const isolatedPort = await listen(isolated);
  try {
    const res = await fetch(`http://127.0.0.1:${isolatedPort}/api/readyz`);
    assert.equal(res.status, 502);
    assert.deepEqual(await res.json(), { error: "UPSTREAM_UNAVAILABLE" });
  } finally {
    isolated.closeAllConnections();
    await new Promise((r) => isolated.close(r));
  }
});

test("refuses a non-http upstream", () => {
  assert.throws(() => createWebServer({ root, upstream: "https://example.com" }), /http:\/\//);
});
