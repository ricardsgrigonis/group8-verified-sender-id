import { useCallback, useEffect, useRef, useState } from "react";
import { isAbort, type ApiError, type ApiResult } from "./api.ts";

type State<T> = { data: T | null; error: ApiError | null; loading: boolean };

/**
 * Loads data, refreshes it every `pollMs` while the tab is visible, and
 * exposes reload(). A newer request aborts the previous one.
 */
export function useApi<T>(
  load: ((signal: AbortSignal) => Promise<ApiResult<T>>) | null,
  deps: readonly unknown[],
  pollMs = 10_000,
) {
  const [state, setState] = useState<State<T>>({ data: null, error: null, loading: load !== null });
  const controller = useRef<AbortController | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    const current = loadRef.current;
    if (!current) return;
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    try {
      const result = await current(next.signal);
      setState((previous) => result.ok
        ? { data: result.data, error: null, loading: false }
        : { data: previous.data, error: result.error, loading: false });
    } catch (error) {
      if (!isAbort(error)) throw error;
    }
  }, []);

  useEffect(() => {
    setState({ data: null, error: null, loading: loadRef.current !== null });
    void reload();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, pollMs);
    return () => {
      window.clearInterval(timer);
      controller.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, pollMs, reload]);

  return { ...state, reload };
}
