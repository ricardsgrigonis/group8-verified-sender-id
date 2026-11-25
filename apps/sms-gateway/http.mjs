/**
 * Framework-neutral request handler for the M1 academic SMS gateway.
 * All principal trust checks and policy decisions remain in the shared
 * packages/sms-gateway-core, which the NestJS adapter uses as well.
 * Inject a trusted snapshot loader for isolated HTTP tests and NestJS reuse.
 */
import { decideSms } from "../../packages/sms-gateway-core/src/gateway.mjs";

function jsonReply(res, code, value) {
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(value));
}

async function jsonRequest(req) {
  if (typeof req.headers["content-type"] !== "string" ||
      !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"])) {
    throw Object.assign(new Error("Expected application/json"), { httpStatus: 415 });
  }
  let bytes = 0;
  let overLimit = false;
  const parts = [];
  for await (const part of req) {
    bytes += part.length;
    if (bytes > 4096) {
      // Drain but do not retain the rest of this localhost request: aborting
      // an async iterator early can destroy the HTTP socket before we send 413.
      overLimit = true;
    } else if (!overLimit) {
      parts.push(part);
    }
  }
  if (overLimit) {
    throw Object.assign(new Error("JSON request exceeds 4 KiB"), { httpStatus: 413 });
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Invalid JSON document"), { httpStatus: 400 });
  }
}

export function createSmsHttpHandler({
  credentials, loadSnapshot, maxSnapshotAgeSeconds = 60,
  nowEpochSeconds,
  logError = console.error,
}) {
  if (!credentials || typeof loadSnapshot !== "function" ||
      !Number.isSafeInteger(maxSnapshotAgeSeconds) ||
      maxSnapshotAgeSeconds < 1 || maxSnapshotAgeSeconds > 3600 ||
      typeof logError !== "function") {
    throw new Error("Invalid trusted SMS HTTP configuration");
  }
  return async (req, res) => {
    const pathMatch = /^\/v1\/operators\/(LMT|Tele2|Bite)\/sms-check$/.exec(req.url ?? "");
    try {
      if (req.method === "GET" && req.url === "/healthz") {
        jsonReply(res, 200, { status: "ok", service: "academic-sms-gateway" });
        return;
      }
      if (req.method !== "POST" || !pathMatch) {
        jsonReply(res, 404, { error: "NOT_FOUND" });
        return;
      }
      const body = await jsonRequest(req);
      const result = await decideSms({
        operatorId: pathMatch[1],
        body,
        headers: req.headers,
        credentials,
        loadSnapshot,
        maxSnapshotAgeSeconds,
        nowEpochSeconds,
      });
      jsonReply(res, result.httpStatus, result.body);
    } catch (error) {
      if ([400, 413, 415].includes(error?.httpStatus)) {
        jsonReply(res, error.httpStatus, { error: error.message });
        return;
      }
      // DB/adapter errors fail CLOSED, even if an authenticated caller could
      // otherwise pass the sender policy. Never print auth token/header values.
      logError("[sms-api] local snapshot read failed:", error?.message ?? "Unknown error");
      jsonReply(res, 503, {
        action: "BLOCK",
        reason: "SNAPSHOT_UNAVAILABLE",
        operatorId: pathMatch?.[1] ?? null,
        snapshotBlockNumber: null,
      });
    }
  };
}
