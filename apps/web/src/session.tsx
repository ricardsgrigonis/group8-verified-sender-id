/**
 * "Act as" session for the synthetic demo actors.
 *
 * Tokens are held only in React state for this tab: never in localStorage,
 * sessionStorage, cookies or the URL. A reload clears them (accepted M3
 * decision: runtime tokens in browser memory).
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { apiRequest } from "./api.ts";

export type Role = "applicant" | "reviewer";
export type ActorId = "applicant-a" | "applicant-b" | "reviewer-a" | "reviewer-b";
export type ActorInfo = { id: ActorId; role: Role; organisation: "demo-a" | "demo-b" | null };

export const ACTORS: readonly ActorInfo[] = [
  { id: "applicant-a", role: "applicant", organisation: "demo-a" },
  { id: "applicant-b", role: "applicant", organisation: "demo-b" },
  { id: "reviewer-a", role: "reviewer", organisation: null },
  { id: "reviewer-b", role: "reviewer", organisation: null },
];

export type ConnectError = "FORMAT" | "INVALID" | "WRONG_ROLE" | "UNAVAILABLE";
export type ActiveActor = ActorInfo & { token: string };

type Session = {
  tokens: Partial<Record<ActorId, string>>;
  active: ActiveActor | null;
  connect: (id: ActorId, token: string) => Promise<ConnectError | null>;
  use: (id: ActorId) => void;
  forget: (id: ActorId) => void;
};

const SessionContext = createContext<Session | null>(null);

// A valid UUID that no application uses. The probe reaches the role check and
// then a "not found" lookup inside a rolled-back transaction: nothing is written.
const PROBE_ID = "00000000-0000-4000-8000-000000000000";

export function normaliseToken(input: string): string | null {
  const token = input.trim().replace(/^Bearer\s+/i, "").toLowerCase();
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

async function probeRole(role: Role, token: string): Promise<ConnectError | null> {
  const result = role === "reviewer"
    ? await apiRequest(`/applications/${PROBE_ID}/verification`, {
      token, method: "POST", body: { evidenceRef: "fixture:demo-a" },
    })
    : await apiRequest(`/applications/${PROBE_ID}/appeal`, {
      token, method: "POST", body: { explanation: "Role check" },
    });
  if (result.ok) return null;
  switch (result.error.code) {
    case "NOT_FOUND": return null; // authenticated with the requested role
    case "UNAUTHENTICATED": return "INVALID";
    case "FORBIDDEN": return "WRONG_ROLE";
    default: return "UNAVAILABLE";
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [tokens, setTokens] = useState<Partial<Record<ActorId, string>>>({});
  const [activeId, setActiveId] = useState<ActorId | null>(null);

  const connect = useCallback(async (id: ActorId, input: string) => {
    const info = ACTORS.find((actor) => actor.id === id);
    const token = normaliseToken(input);
    if (!info || !token) return "FORMAT" as const;
    const error = await probeRole(info.role, token);
    if (error) return error;
    setTokens((current) => ({ ...current, [id]: token }));
    setActiveId(id);
    return null;
  }, []);

  const use = useCallback((id: ActorId) => setActiveId(id), []);

  const forget = useCallback((id: ActorId) => {
    setTokens((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    setActiveId((current) => (current === id ? null : current));
  }, []);

  const value = useMemo<Session>(() => {
    const info = ACTORS.find((actor) => actor.id === activeId);
    const token = activeId ? tokens[activeId] : undefined;
    return { tokens, active: info && token ? { ...info, token } : null, connect, use, forget };
  }, [tokens, activeId, connect, use, forget]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}
