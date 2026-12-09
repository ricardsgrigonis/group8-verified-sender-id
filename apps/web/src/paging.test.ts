import assert from "node:assert/strict";
import test from "node:test";
import type { ApiResult, ApplicationDetail, ApplicationPage, ApplicationSummary, HistoryEntry } from "./api.ts";
import { loadApplicationPages, loadedFor, loadHistoryPages, shownFor, uniqueBy } from "./paging.ts";

const app = (id: string) => ({ id }) as ApplicationSummary;
const entry = (sequence: string) => ({ sequence }) as HistoryEntry;

/** A newest-first list served like GET /applications, cursor = last id of the page. */
function serveList(ids: string[]) {
  const calls: { before: string | null; limit: number }[] = [];
  const fetchPage = async (before: string | null, limit: number): Promise<ApiResult<ApplicationPage>> => {
    calls.push({ before, limit });
    const start = before === null ? 0 : ids.indexOf(before) + 1;
    const page = ids.slice(start, start + limit);
    const more = start + limit < ids.length;
    return { ok: true, data: { applications: page.map(app), nextCursor: more ? page.at(-1)! : null } };
  };
  return { fetchPage, calls };
}

test("a result is shown only under the filter it was requested for", () => {
  const pending = { key: "reviewer|SUBMITTED", data: ["a", "b", "c"] };
  // Loaded for this filter: shown, also while a refresh has cleared the fresh result.
  assert.deepEqual(shownFor(pending.key, pending, null), pending.data);
  assert.deepEqual(shownFor(pending.key, null, pending), pending.data);
  // The filter changed: the hook still holds the previous filter's result.
  assert.equal(shownFor("reviewer|APPEALED", pending, pending), null);
  assert.equal(shownFor("reviewer|APPEALED", null, pending), null);
  // The new filter's result wins over an older one kept for it.
  const appeals = { key: "reviewer|APPEALED", data: [] as string[] };
  assert.deepEqual(shownFor(appeals.key, appeals, { key: appeals.key, data: ["old"] }), []);
});

test("loadedFor tags a result with its key and passes an error through", () => {
  assert.deepEqual(loadedFor("k", { ok: true, data: 1 }), { ok: true, data: { key: "k", data: 1 } });
  const failed = { ok: false as const, error: { code: "UNAVAILABLE" as const, status: 503, detail: null } };
  assert.equal(loadedFor("k", failed), failed);
});

test("uniqueBy keeps the first occurrence in order", () => {
  assert.deepEqual(uniqueBy(["a", "b", "a", "c", "b"], (x) => x), ["a", "b", "c"]);
});

test("one page shown: one request for one page", async () => {
  const ids = Array.from({ length: 60 }, (_, i) => `id${i}`);
  const { fetchPage, calls } = serveList(ids);
  const result = await loadApplicationPages(fetchPage, 25);
  assert.ok(result.ok);
  assert.deepEqual(result.data.applications.map((a) => a.id), ids.slice(0, 25));
  assert.equal(result.data.nextCursor, "id24");
  assert.deepEqual(calls, [{ before: null, limit: 25 }]);
});

test("three pages shown: reloaded from the start in one request", async () => {
  const ids = Array.from({ length: 80 }, (_, i) => `id${i}`);
  const { fetchPage, calls } = serveList(ids);
  const result = await loadApplicationPages(fetchPage, 75);
  assert.ok(result.ok);
  assert.equal(result.data.applications.length, 75);
  assert.deepEqual(calls, [{ before: null, limit: 75 }]);
});

test("more than the API's maximum follows the cursor", async () => {
  const ids = Array.from({ length: 130 }, (_, i) => `id${i}`);
  const { fetchPage, calls } = serveList(ids);
  const result = await loadApplicationPages(fetchPage, 125);
  assert.ok(result.ok);
  assert.deepEqual(result.data.applications.map((a) => a.id), ids.slice(0, 125));
  assert.deepEqual(calls, [{ before: null, limit: 100 }, { before: "id99", limit: 25 }]);
});

test("a new item at the top keeps every older item in the list", async () => {
  // Before: id0..id29, two pages shown (50 wanted). Then "new" is created.
  const ids = ["new", ...Array.from({ length: 30 }, (_, i) => `id${i}`)];
  const { fetchPage } = serveList(ids);
  const result = await loadApplicationPages(fetchPage, 50);
  assert.ok(result.ok);
  assert.deepEqual(result.data.applications.map((a) => a.id), ids);
  assert.equal(result.data.nextCursor, null);
});

test("an item seen twice across requests is shown once", async () => {
  const pages: ApiResult<ApplicationPage>[] = [
    { ok: true, data: { applications: [app("a"), app("b")], nextCursor: "b" } },
    { ok: true, data: { applications: [app("b"), app("c")], nextCursor: null } },
  ];
  const result = await loadApplicationPages(async () => pages.shift()!, 4, 2);
  assert.ok(result.ok);
  assert.deepEqual(result.data.applications.map((a) => a.id), ["a", "b", "c"]);
});

test("an error on any page is returned instead of a partial list", async () => {
  const error = { code: "UNAVAILABLE", status: 503, detail: null } as const;
  const pages: ApiResult<ApplicationPage>[] = [
    { ok: true, data: { applications: [app("a")], nextCursor: "a" } },
    { ok: false, error },
  ];
  const result = await loadApplicationPages(async () => pages.shift()!, 2, 1);
  assert.deepEqual(result, { ok: false, error });
});

test("history: reloading the pages shown picks up new entries on the last page", async () => {
  // 55 entries existed; both pages were shown (50 + 5). Two more were added.
  const all = Array.from({ length: 57 }, (_, i) => entry(String(i + 1)));
  const calls: (string | null)[] = [];
  const fetchPage = async (after: string | null): Promise<ApiResult<ApplicationDetail>> => {
    calls.push(after);
    const start = after === null ? 0 : Number(after);
    const history = all.slice(start, start + 50);
    const more = start + 50 < all.length;
    return {
      ok: true,
      data: { application: { id: "x" } as ApplicationDetail["application"], history, nextHistoryCursor: more ? history.at(-1)!.sequence : null },
    };
  };
  const result = await loadHistoryPages(fetchPage, 2);
  assert.ok(result.ok);
  assert.equal(result.data.history.length, 57);
  assert.equal(result.data.nextHistoryCursor, null);
  assert.deepEqual(calls, [null, "50"]);
});

test("history: one page shown loads only the first page", async () => {
  let calls = 0;
  const fetchPage = async (): Promise<ApiResult<ApplicationDetail>> => {
    calls += 1;
    return {
      ok: true,
      data: { application: { id: "x" } as ApplicationDetail["application"], history: [entry("1")], nextHistoryCursor: "1" },
    };
  };
  const result = await loadHistoryPages(fetchPage, 1);
  assert.ok(result.ok);
  assert.equal(result.data.nextHistoryCursor, "1");
  assert.equal(calls, 1);
});
