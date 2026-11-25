/**
 * Temporary Node HTTP transport for the M1 academic SMS simulation.
 * The request handler and policy are independently testable and designed to
 * be reused by the required NestJS transport in a later acceptance slice.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { postgresPassword } from "../../packages/postgres-password/src/postgres-password.mjs";
import { validateCredentialConfig } from "../../packages/sms-gateway-core/src/gateway.mjs";
import { createSmsHttpHandler } from "./http.mjs";
import { loadOperatorSnapshot } from "./postgres.mjs";

const port = Number(process.env.SMS_API_PORT ?? 3000);
const snapshotAgeSeconds = Number(process.env.MAX_SNAPSHOT_AGE_SECONDS ?? 60);
const configFile = process.env.SMS_AUTH_CONFIG_FILE ?? "/fixture/credentials.json";
if (!Number.isSafeInteger(port) || port < 1 || port > 65535 ||
    !Number.isSafeInteger(snapshotAgeSeconds) ||
    snapshotAgeSeconds < 1 || snapshotAgeSeconds > 3600) {
  throw new Error("Invalid SMS API listening port or maximum snapshot age");
}
const credentials = validateCredentialConfig(
  JSON.parse(await readFile(configFile, "utf8")),
);
for (const key of ["PGHOST", "PGUSER", "PGDATABASE"]) {
  if (!process.env[key]) throw new Error(`Missing internal PostgreSQL setting ${key}`);
}
// From PGPASSWORD_FILE (a mounted secret) or PGPASSWORD; refuse to start with neither.
postgresPassword();

const server = createServer(createSmsHttpHandler({
  credentials,
  loadSnapshot: loadOperatorSnapshot,
  maxSnapshotAgeSeconds: snapshotAgeSeconds,
}));
server.requestTimeout = 10_000;
server.headersTimeout = 10_000;
server.listen(port, "0.0.0.0", () => {
  console.log(`[sms-api] academic local-snapshot gateway listening on port ${port}`);
});
