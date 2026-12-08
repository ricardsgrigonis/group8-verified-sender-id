import { useCallback, useEffect, useRef, useState } from "react";
import { checkReadiness, type Readiness } from "./api.ts";

const POLL_MS = 10_000;

export type ReadinessState = {
  readiness: Readiness | "checking";
  latencyMs: number | null;
  checkedAt: Date | null;
};

/** Polls /api/readyz every 10 seconds and on demand. */
export function useReadiness() {
  const [state, setState] = useState<ReadinessState>({
    readiness: "checking",
    latencyMs: null,
    checkedAt: null,
  });
  const controller = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    try {
      const result = await checkReadiness(current.signal);
      setState({ ...result, checkedAt: new Date() });
    } catch {
      // Aborted by a newer check or by unmounting.
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => {
      window.clearInterval(timer);
      controller.current?.abort();
    };
  }, [refresh]);

  return { ...state, refresh };
}
