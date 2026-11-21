/**
 * Same-origin API client. The web server forwards /api/* to the NestJS
 * service, so the browser never needs cross-origin access to the API.
 */
export const API_BASE = "/api";

export type Readiness = "ready" | "unavailable" | "unreachable";
export type ReadinessResult = { readiness: Readiness; latencyMs: number | null };

export async function checkReadiness(signal?: AbortSignal): Promise<ReadinessResult> {
  const started = performance.now();
  try {
    const response = await fetch(`${API_BASE}/readyz`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal,
    });
    const latencyMs = Math.round(performance.now() - started);
    if (response.ok) return { readiness: "ready", latencyMs };
    // 503 comes from NestJS itself; 502/504 mean the web server could not reach it.
    return response.status === 503
      ? { readiness: "unavailable", latencyMs }
      : { readiness: "unreachable", latencyMs: null };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { readiness: "unreachable", latencyMs: null };
  }
}
