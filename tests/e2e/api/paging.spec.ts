import { expect, test } from "@playwright/test";
import { as, json, submit } from "../support/api.ts";
import { uniqueSenderId } from "../support/names.ts";

// A10: an application's audit history comes in pages of 50.

test("a long history is read in pages without gaps or repeats", async ({ request }) => {
  const application = await submit(request, uniqueSenderId());
  const path = `/applications/${application.id}`;
  const reviewer = as(request, "reviewer-a");
  // Each company check adds one history entry: 1 submission + 51 checks.
  for (let check = 0; check < 51; check++) {
    await json(await reviewer.post(`${path}/verification`, { evidenceRef: "fixture:demo-a" }), 201);
  }

  const first = await json(await reviewer.get(path), 200);
  expect(first.history).toHaveLength(50);
  expect(first.nextHistoryCursor).toBe(first.history[49].sequence);

  const second = await json(await reviewer.get(`${path}?after=${first.nextHistoryCursor}`), 200);
  expect(second.history).toHaveLength(2);
  expect(second.nextHistoryCursor).toBeNull();

  const sequences = [...first.history, ...second.history].map((entry: any) => BigInt(entry.sequence));
  expect(sequences.every((sequence, i) => i === 0 || sequence > sequences[i - 1]!)).toBe(true);
  expect([...first.history, ...second.history].map((entry: any) => entry.action))
    .toEqual(["SUBMITTED", ...Array(51).fill("MOCK_KYB_CHECKED")]);
});

// A11: application lists, newest first, with an opaque "before" cursor.

test("a list is read page by page, newest first", async ({ request }) => {
  const applicant = as(request, "applicant-b");
  const created = [];
  for (let i = 0; i < 3; i++) created.push((await submit(request, uniqueSenderId(), "applicant-b")).id);

  const first = await json(await applicant.get("/applications?limit=2"), 200);
  expect(first.applications.map((a: any) => a.id)).toEqual([created[2], created[1]]);
  expect(first.nextCursor).toEqual(expect.any(String));

  const second = await json(await applicant.get(`/applications?limit=2&before=${encodeURIComponent(first.nextCursor)}`), 200);
  expect(second.applications[0].id).toBe(created[0]);
});

test("a status filter returns only those statuses", async ({ request }) => {
  const list = await json(await as(request, "reviewer-a").get("/applications?limit=100&status=SUBMITTED,UNDER_REVIEW"), 200);
  expect(list.applications.length).toBeGreaterThan(0);
  expect(list.applications.every((a: any) => ["SUBMITTED", "UNDER_REVIEW"].includes(a.status))).toBe(true);
});

test("malformed list queries are refused", async ({ request }) => {
  const reviewer = as(request, "reviewer-a");
  for (const query of [
    "limit=0", "limit=101", "limit=abc",
    "status=NOPE", "status=", "status=SUBMITTED&status=ACTIVE",
    "before=not-a-cursor", "unknown=1",
  ]) {
    expect((await reviewer.get(`/applications?${query}`)).status(), query).toBe(400);
  }
});
