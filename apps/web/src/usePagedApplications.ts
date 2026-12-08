import { useRef, useState } from "react";
import { apiRequest, type ApplicationPage } from "./api.ts";
import { loadApplicationPages } from "./paging.ts";
import { useApi } from "./useApi.ts";

/**
 * GET /applications with "load more", refreshed every 10 seconds. Each
 * refresh reloads every page shown so far and replaces the whole list (see
 * paging.ts), so items are never missing or shown twice.
 */
export function usePagedApplications(token: string | null, statuses: string | null, pageSize = 25) {
  const key = `${token ?? ""}|${statuses ?? ""}`;
  // How many items to show. Starts again at one page for another filter or actor.
  const [want, setWant] = useState({ key, items: pageSize });
  const wanted = want.key === key ? want.items : pageSize;

  const list = useApi<ApplicationPage>(
    token
      ? (signal) => loadApplicationPages((before, limit) => apiRequest<ApplicationPage>(
        `/applications?limit=${limit}${statuses ? `&status=${statuses}` : ""}${before ? `&before=${encodeURIComponent(before)}` : ""}`,
        { token, signal },
      ), wanted)
      : null,
    [token, statuses, wanted],
  );

  // useApi clears its data while a new request for more items runs. Keep
  // showing the list already loaded for the same filter meanwhile.
  const last = useRef<{ key: string; data: ApplicationPage } | null>(null);
  if (list.data) last.current = { key, data: list.data };
  const data = list.data ?? (last.current?.key === key ? last.current.data : null);

  return {
    items: data?.applications ?? [],
    hasMore: Boolean(data?.nextCursor),
    loading: list.loading && !data,
    error: list.error,
    reload: list.reload,
    loadMore: () => setWant({ key, items: wanted + pageSize }),
  };
}
