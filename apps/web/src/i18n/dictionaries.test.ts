import assert from "node:assert/strict";
import test from "node:test";
import { en } from "./en.ts";
import { lv } from "./lv.ts";

type Tree = Record<string, unknown>;

function shape(value: unknown, path = "", out: string[] = []): string[] {
  if (typeof value === "function") out.push(`${path}()${value.length}`);
  else if (Array.isArray(value)) value.forEach((item, i) => shape(item, `${path}[${i}]`, out));
  else if (value && typeof value === "object") {
    for (const key of Object.keys(value as Tree).sort()) shape((value as Tree)[key], `${path}.${key}`, out);
  } else out.push(`${path}:${typeof value}`);
  return out;
}

function strings(value: unknown, path = "", out: [string, string][] = []): [string, string][] {
  if (typeof value === "string") out.push([path, value]);
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value as Tree)) strings(item, `${path}.${key}`, out);
  }
  return out;
}

test("English has exactly the Latvian keys, value types and function arities", () => {
  assert.deepEqual(shape(en), shape(lv));
});

test("no dictionary contains an empty string", () => {
  for (const [name, dictionary] of [["lv", lv], ["en", en]] as const) {
    for (const [path, value] of strings(dictionary)) assert.notEqual(value.trim(), "", `${name}${path}`);
  }
});

test("dictionary functions produce text in both languages", () => {
  assert.match(lv.session.requiredDetail("Pieteicējs"), /„Pieteicējs”/);
  assert.match(en.session.requiredDetail("Applicant"), /“Applicant”/);
  assert.equal(en.myApplications.count(3), "3 shown");
});
