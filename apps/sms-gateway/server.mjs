/**
 * Temporary dependency-free HTTP adapter for the M1 SMS simulator.
 * Core authentication and policy are transport-independent; NestJS adapter
 * remains a separate integration once its package lock is validated.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { decideSms, validateCredentialConfig } from "./gateway.mjs";
import { loadOperatorSnapshot } from "./postgres.mjs";

const PORT = Number(process.env.SMS_API_PORT ?? 3000);
const MAX_AGE = Number(process.env.MAX_SNAPSHOT_AGE_SECONDS ?? 60);
const AUTH_CONFIG = process.env.SMS_AUTH_CONFIG_FILE ?? "/fixture/credentials.json";
if (!Number.isSafeInteger(PORT) || PORT < 1 || PORT > 65535 ||
    !Number.isSafeInteger(MAX_AGE) || MAX_AGE < 1 || MAX_AGE > 3600) {
  throw new Error("Invalid SMS API port or snapshot freshness limit");
}
const credentials = validateCredentialConfig(
  JSON.parse(await readFile(AUTH_CONFIG, "utf8")),
);
for (const env of ["PGHOST", "PGUSER", "PGDATABASE", "PGPASSWORD"]) {
  if (!process.env[env]) throw new Error(`Missing internal PostgreSQL setting ${env}`);
}
const reply = (res, status, payload) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(payload));
};

async function readRequestJson(req) {
  if (!req.headers["content-type"]?.toLowerCase().startsWith("application/json")) {
    throw Object.assign(new Error("Content type must be application/json"), { status: 415 });
  }
  let total = 0;
  const chunks = [];
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 4096) throw Object.assign(new Error("JSON request too large"), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Invalid JSON document"), { status: 400 });
  }
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/healthz") {
      reply(res, 200, { status: "ok", service: "academic-sms-gateway" });
      return;
    }
    const route = /^\/v1\/operators\/(LMT|Tele2|Bite)\/sms-check$/.exec(req.url ?? "");
    if (!route || req.method !== "POST") {
      reply(res, 404, { error: "NOT_FOUND" });
      return;
    }
    const body = await readRequestJson(req);
    const result = await decideSms({
      operatorId: route[1],
      body,
      headers: req.headers,
      credentials,
      loadSnapshot: loadOperatorSnapshot,
      maxSnapshotAgeSeconds: MAX_AGE,
    });
    reply(res, result.httpStatus, result.body);
  } catch (error) {
    if (error?.status === 400 || error?.status === 413 || error?.status === 415) {
      reply(res, error.status, { error: error.message });
      return;
    }
    // Fail closed on SQL/network errors. No credential contents in logs.
    console.error("[sms-api] internal read failure:", error?.message ?? "Unknown error");
    reply(res, 503, {
      action: "BLOCK",
      reason: "SNAPSHOT_UNAVAILABLE",
      // Route validation above already restricts this segment to known operators.
      operatorId: (req.url ?? "").split("/")[3] ?? null,
      snapshotBlockNumber: null,
    });
  }
});
server.requestTimeout = 10_000;
server.headersTimeout = 10_000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`[sms-api] academic local-snapshot gateway listening on port ${PORT}`);
});
