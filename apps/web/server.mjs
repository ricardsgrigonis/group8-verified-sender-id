/**
 * Static file server and same-origin API proxy for the React interface.
 *
 * - Serves the Vite build from WEB_ROOT, falling back to index.html for
 *   client-side routes.
 * - Forwards /api/* to the NestJS service with the /api prefix removed.
 *   Only Accept, Authorization, X-Client-Authorization and Content-Type are
 *   forwarded. Cookies and other browser headers never reach the API.
 * - The upstream host is fixed at start-up; a request path cannot select a
 *   different host.
 *
 * Dependency-free so that it runs on the pinned Node image without extra
 * packages. Bearer tokens pass through in memory and are never logged.
 */
import { createServer, request as httpRequest } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

export const SECURITY_HEADERS = Object.freeze({
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
});

// x-client-authorization carries the separate client-account credential of an SMS check.
const FORWARDED_REQUEST_HEADERS = ["accept", "authorization", "content-type", "x-client-authorization"];
const FORWARDED_RESPONSE_HEADERS = ["content-type", "retry-after"];
const API_METHODS = new Set(["GET", "HEAD", "POST"]);
const STATIC_METHODS = new Set(["GET", "HEAD"]);

function send(res, status, headers, body = "") {
  const payload = typeof body === "string" ? Buffer.from(body) : body;
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...headers,
    "Content-Length": String(payload.length),
  });
  res.end(res.req.method === "HEAD" ? undefined : payload);
}

function sendJson(res, status, value, headers = {}) {
  send(res, status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  }, JSON.stringify(value));
}

class BodyTooLarge extends Error {}

function readBody(req, limit) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new BodyTooLarge());
        req.pause();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function forward(target, req, path, body, timeoutMs, maxResponseBytes) {
  const headers = {};
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = req.headers[name];
    if (typeof value === "string") headers[name] = value;
  }
  if (body.length > 0) headers["content-length"] = String(body.length);

  return new Promise((resolveResponse, reject) => {
    const upstream = httpRequest({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      method: req.method,
      path,
      headers,
      timeout: timeoutMs,
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > maxResponseBytes) {
          upstream.destroy(new Error("Upstream response too large"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolveResponse({
        status: response.statusCode ?? 502,
        headers: response.headers,
        body: Buffer.concat(chunks),
      }));
      response.on("error", reject);
    });
    upstream.on("timeout", () => {
      const error = new Error("Upstream timeout");
      error.code = "UPSTREAM_TIMEOUT";
      upstream.destroy(error);
    });
    upstream.on("error", reject);
    upstream.end(body.length > 0 ? body : undefined);
  });
}

async function handleApi(res, req, url, options) {
  if (!API_METHODS.has(req.method)) {
    sendJson(res, 405, { error: "METHOD_NOT_ALLOWED" }, { Allow: "GET, HEAD, POST" });
    return;
  }
  let body;
  try {
    body = await readBody(req, options.maxBodyBytes);
  } catch (error) {
    if (error instanceof BodyTooLarge) {
      sendJson(res, 413, { error: "REQUEST_TOO_LARGE" }, { Connection: "close" });
      return;
    }
    throw error;
  }
  const path = (url.pathname.slice("/api".length) || "/") + url.search;
  try {
    const upstream = await forward(options.target, req, path, body,
      options.timeoutMs, options.maxResponseBytes);
    const headers = { "Cache-Control": "no-store" };
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const value = upstream.headers[name];
      if (typeof value === "string") headers[name] = value;
    }
    send(res, upstream.status, headers, upstream.body);
  } catch (error) {
    const timeout = error?.code === "UPSTREAM_TIMEOUT";
    console.error(`[web] API ${req.method} ${url.pathname} failed: ${timeout ? "timeout" : error?.code ?? "error"}`);
    sendJson(res, timeout ? 504 : 502, { error: timeout ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE" });
  }
}

async function readFileIfPresent(path) {
  try {
    const info = await stat(path);
    return info.isFile() ? await readFile(path) : null;
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null;
    throw error;
  }
}

async function handleStatic(res, req, url, root) {
  if (!STATIC_METHODS.has(req.method)) {
    send(res, 405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" }, "Method not allowed\n");
    return;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    send(res, 400, { "Content-Type": "text/plain; charset=utf-8" }, "Bad request\n");
    return;
  }
  if (decoded.includes("\0")) {
    send(res, 400, { "Content-Type": "text/plain; charset=utf-8" }, "Bad request\n");
    return;
  }
  const candidate = resolve(root, "." + decoded);
  const inside = candidate === root || candidate.startsWith(root + sep);
  const file = inside && decoded !== "/" ? await readFileIfPresent(candidate) : null;
  if (file) {
    const immutable = decoded.startsWith("/assets/");
    send(res, 200, {
      "Content-Type": CONTENT_TYPES[extname(candidate)] ?? "application/octet-stream",
      "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    }, file);
    return;
  }
  // Client-side routes have no file extension; missing assets stay 404.
  if (inside && extname(decoded) === "") {
    const index = await readFileIfPresent(resolve(root, "index.html"));
    if (index) {
      send(res, 200, { "Content-Type": CONTENT_TYPES[".html"], "Cache-Control": "no-cache" }, index);
      return;
    }
  }
  send(res, 404, { "Content-Type": "text/plain; charset=utf-8" }, "Not found\n");
}

export function createWebServer({
  root,
  upstream,
  timeoutMs = 120_000,
  maxBodyBytes = 64 * 1024,
  maxResponseBytes = 2 * 1024 * 1024,
}) {
  const target = new URL(upstream);
  if (target.protocol !== "http:") throw new Error("API upstream must use http:// inside the lab network");
  const options = { target, timeoutMs, maxBodyBytes, maxResponseBytes };
  const absoluteRoot = resolve(root);

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://web.invalid");
      if (url.pathname === "/healthz") {
        sendJson(res, 200, { status: "ok", service: "trusted-sender-web" });
      } else if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        await handleApi(res, req, url, options);
      } else {
        await handleStatic(res, req, url, absoluteRoot);
      }
    } catch (error) {
      console.error(`[web] unexpected error: ${error?.message ?? error}`);
      if (!res.headersSent) sendJson(res, 500, { error: "INTERNAL_ERROR" });
      else res.destroy();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.WEB_PORT ?? 8080);
  const root = process.env.WEB_ROOT ?? resolve(import.meta.dirname, "dist");
  const upstream = process.env.API_UPSTREAM_URL ?? "http://sms-api-nest:3000";
  const timeoutMs = Number(process.env.API_TIMEOUT_MS ?? 120_000);
  const server = createWebServer({ root, upstream, timeoutMs });
  server.listen(port, "0.0.0.0", () => {
    console.log(`[web] serving ${root} on :${port}, API → ${new URL(upstream).origin}`);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
