import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_LIST_LIMIT, decodeListCursor, encodeListCursor, parseListQuery,
} from "../dist/application-list.js";

const cursor = { createdAt: "2026-11-21T15:12:39.123456Z", id: "550e8400-e29b-41d4-a716-446655440000" };

test("defaults to the newest page without filters", () => {
  assert.deepEqual(parseListQuery({}), { statuses: null, before: null, limit: DEFAULT_LIST_LIMIT });
  assert.deepEqual(parseListQuery(undefined), { statuses: null, before: null, limit: DEFAULT_LIST_LIMIT });
});

test("accepts known status filters and removes duplicates", () => {
  assert.deepEqual(parseListQuery({ status: "SUBMITTED,UNDER_REVIEW,SUBMITTED" }).statuses,
    ["SUBMITTED", "UNDER_REVIEW"]);
});

test("rejects unknown statuses, empty filters and repeated parameters", () => {
  for (const query of [{ status: "BOGUS" }, { status: "" }, { status: "ACTIVE," }, { status: ["ACTIVE", "REJECTED"] }]) {
    assert.throws(() => parseListQuery(query), { status: 400 }, JSON.stringify(query));
  }
});

test("bounds the page size", () => {
  assert.equal(parseListQuery({ limit: "1" }).limit, 1);
  assert.equal(parseListQuery({ limit: "100" }).limit, 100);
  for (const limit of ["0", "101", "-1", "2.5", "abc", "0010000"]) {
    assert.throws(() => parseListQuery({ limit }), { status: 400 }, limit);
  }
});

test("rejects unknown query parameters", () => {
  assert.throws(() => parseListQuery({ applicant: "applicant-b" }), { status: 400 });
});

test("round-trips an opaque cursor", () => {
  const encoded = encodeListCursor(cursor);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeListCursor(encoded), cursor);
  assert.deepEqual(parseListQuery({ before: encoded }).before, cursor);
});

test("rejects malformed or tampered cursors", () => {
  const encode = (text) => Buffer.from(text).toString("base64url");
  for (const before of [
    "not base64!",
    encode("2026-11-21T15:12:39Z|550e8400-e29b-41d4-a716-446655440000"),
    encode(`${cursor.createdAt}|not-a-uuid`),
    encode(`${cursor.createdAt}|${cursor.id}|extra`),
    encode("2026-13-45T99:99:99.000000Z|550e8400-e29b-41d4-a716-446655440000"),
    encode("'; DROP TABLE sender_applications; --"),
  ]) {
    assert.throws(() => parseListQuery({ before }), { status: 400 }, before);
  }
});
