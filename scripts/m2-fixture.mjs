import { randomBytes, createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const principals = ["applicant-a", "applicant-b", "reviewer-a", "reviewer-b"];

function readFixture(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile()) throw new Error("Expected a regular M2 fixture file");

  let values;
  try {
    values = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    // JSON parser diagnostics may contain raw fragments of bearer tokens.
    throw new Error("Unable to read M2 fixture JSON");
  }
  if (!values || typeof values !== "object" || Array.isArray(values) ||
      !principals.every(id => typeof values[id] === "string" && /^[a-f0-9]{64}$/.test(values[id])) ||
      new Set(principals.map(id => values[id])).size !== principals.length) {
    throw new Error("Expected distinct M2 fixture values for all four principals");
  }
  return values;
}

export function ensureFixture(directory) {
  const tokensPath = join(directory, "tokens.json");
  const credentialsPath = join(directory, "credentials.json");
  let tokens = readFixture(tokensPath);
  const credentials = readFixture(credentialsPath);
  const exclusive = { flag: "wx", mode: 0o600 };
  if (!tokens) {
    if (credentials) throw new Error("Existing credentials require their original tokens.json");
    tokens = Object.fromEntries(principals.map(id => [id, randomBytes(32).toString("hex")]));
    writeFileSync(tokensPath, JSON.stringify(tokens), exclusive);
  }

  const hashes = Object.fromEntries(principals.map(id => [
    id, createHash("sha256").update(tokens[id]).digest("hex"),
  ]));
  if (!credentials) {
    writeFileSync(credentialsPath, JSON.stringify(hashes), exclusive);
  } else if (!principals.every(id => credentials[id] === hashes[id])) {
    throw new Error("M2 credentials and tokens do not match");
  }
}

if (import.meta.main) ensureFixture(process.cwd());
