/**
 * Loading of paged lists that are refreshed while the user looks at them.
 *
 * Refreshing only the first page and keeping the pages loaded later with
 * "load more" goes wrong as soon as the list changes: a new item pushes the
 * last item of page one past the start of page two, so it disappears, and an
 * item leaving a filtered view pulls an item from page two onto page one, so
 * it is shown twice. Every refresh therefore loads all pages shown so far,
 * from the start, and replaces the whole list. Pure functions, so they can be
 * unit-tested without React.
 */
import type { ApiResult, ApplicationDetail, ApplicationPage, ApplicationSummary, HistoryEntry } from "./api.ts";

/** Keeps the first occurrence of each key, in order. */
export function uniqueBy<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const value = key(item);
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

/**
 * Application lists, newest first. Loads pages from the start until `wanted`
 * items are loaded or the list ends. The API allows up to `maxLimit` items per
 * request, so several "load more" steps usually need only one request.
 */
export async function loadApplicationPages(
  fetchPage: (before: string | null, limit: number) => Promise<ApiResult<ApplicationPage>>,
  wanted: number,
  maxLimit = 100,
): Promise<ApiResult<ApplicationPage>> {
  const items: ApplicationSummary[] = [];
  let cursor: string | null = null;
  do {
    const result = await fetchPage(cursor, Math.min(maxLimit, wanted - items.length));
    if (!result.ok) return result;
    items.push(...result.data.applications);
    cursor = result.data.nextCursor;
    if (result.data.applications.length === 0) break;
  } while (cursor && items.length < wanted);
  // An item created between two requests can shift one onto the next page twice.
  return { ok: true, data: { applications: uniqueBy(items, (item) => item.id), nextCursor: cursor } };
}

/**
 * An application's audit history, oldest first. It only grows at the end, so
 * the first `pages` pages always start at the same entries. Reloading them
 * shows new entries on the last page, and "load more" appears again when the
 * history outgrows the pages shown.
 */
export async function loadHistoryPages(
  fetchPage: (after: string | null) => Promise<ApiResult<ApplicationDetail>>,
  pages: number,
): Promise<ApiResult<ApplicationDetail>> {
  const first = await fetchPage(null);
  if (!first.ok) return first;
  const history: HistoryEntry[] = [...first.data.history];
  let cursor = first.data.nextHistoryCursor;
  for (let page = 1; page < pages && cursor; page += 1) {
    const next = await fetchPage(cursor);
    if (!next.ok) return next;
    history.push(...next.data.history);
    cursor = next.data.nextHistoryCursor;
  }
  return {
    ok: true,
    data: { ...first.data, history: uniqueBy(history, (entry) => entry.sequence), nextHistoryCursor: cursor },
  };
}
