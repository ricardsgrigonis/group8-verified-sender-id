/**
 * "Act as" session for the synthetic demo actors.
 *
 * Tokens are held only in React state for this tab: never in localStorage,
 * sessionStorage, cookies or the URL. A reload clears them (accepted M3
 * decision: runtime tokens in browser memory).
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { getSession, getSmsIdentity, getSnapshot, smsCheck } from "./api.ts";
import { actorMismatch } from "./sessionChecks.ts";
import {
  classifyAggregatorIdentity, classifyClientCheck, normaliseSmsToken, testSenders,
  type SmsCredentialId, type SmsVerifyError,
} from "./smsSecrets.ts";

export type Role = "applicant" | "reviewer";
export type ActorId = "applicant-a" | "applicant-b" | "reviewer-a" | "reviewer-b";
export type ActorInfo = { id: ActorId; role: Role; organisation: "demo-a" | "demo-b" | null };

export const ACTORS: readonly ActorInfo[] = [
  { id: "applicant-a", role: "applicant", organisation: "demo-a" },
  { id: "applicant-b", role: "applicant", organisation: "demo-b" },
  { id: "reviewer-a", role: "reviewer", organisation: null },
  { id: "reviewer-b", role: "reviewer", organisation: null },
];

export type ConnectError = "FORMAT" | "INVALID" | "WRONG_ROLE" | "WRONG_ACTOR" | "UNAVAILABLE";

/** SMS check credentials from infra/besu/generated/api/secrets.json. */
export type { SmsCredentialId, SmsVerifyError } from "./smsSecrets.ts";
export const SMS_CREDENTIALS: readonly { id: SmsCredentialId; kind: "aggregator" | "client" }[] = [
  { id: "aggregatorA", kind: "aggregator" },
  { id: "aggregatorB", kind: "aggregator" },
  { id: "clientGood", kind: "client" },
  { id: "clientOther", kind: "client" },
];
export type ActiveActor = ActorInfo & { token: string };

type Session = {
  tokens: Partial<Record<ActorId, string>>;
  active: ActiveActor | null;
  connect: (id: ActorId, token: string) => Promise<ConnectError | null>;
  use: (id: ActorId) => void;
  forget: (id: ActorId) => void;
  smsTokens: Partial<Record<SmsCredentialId, string>>;
  saveSms: (id: SmsCredentialId, token: string) => Promise<SmsVerifyError | null>;
  forgetSms: (id: SmsCredentialId) => void;
};

const SessionContext = createContext<Session | null>(null);

export function normaliseToken(input: string): string | null {
  const token = input.trim().replace(/^Bearer\s+/i, "").toLowerCase();
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

/** Asks the API whose token this is: it must be this row's actor, not just the same role. */
async function checkActor(actor: ActorInfo, token: string): Promise<ConnectError | null> {
  const result = await getSession(token);
  if (!result.ok) return result.error.code === "UNAUTHENTICATED" ? "INVALID" : "UNAVAILABLE";
  return actorMismatch(actor, result.data);
}

/**
 * Aggregator rows: the API names the aggregator the key belongs to, which
 * must be the row's own (A's and B's keys are both valid, so a swap would
 * otherwise pass). Client rows: a read-only SMS check at LMT, sent with
 * aggregator A for a name it may send, so the decision must match the row
 * (allowed / not authorised).
 */
async function verifySmsKey(
  id: SmsCredentialId,
  token: string,
  aggregatorA: string | null,
): Promise<SmsVerifyError | null> {
  if (id === "aggregatorA" || id === "aggregatorB") {
    const identity = await getSmsIdentity({ aggregator: token });
    return identity.ok ? classifyAggregatorIdentity(id, identity.data) : "UNAVAILABLE";
  }

  const snapshot = await getSnapshot("LMT");
  if (!snapshot.ok || !snapshot.data.available) return "UNAVAILABLE";
  const senders = testSenders(snapshot.data.registrations, Math.floor(Date.now() / 1000));
  if (senders.length === 0) return "NO_TEST_SENDER";
  if (!aggregatorA) return "NEED_AGGREGATOR";
  for (const sender of senders) {
    const result = await smsCheck("LMT", sender, { aggregator: aggregatorA, client: token });
    if (!result.ok) return "UNAVAILABLE";
    const verdict = classifyClientCheck(id, result.data.reason);
    if (verdict !== "RETRY_OTHER_SENDER") return verdict;
  }
  return "NO_TEST_SENDER";
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [tokens, setTokens] = useState<Partial<Record<ActorId, string>>>({});
  const [activeId, setActiveId] = useState<ActorId | null>(null);
  const [smsTokens, setSmsTokens] = useState<Partial<Record<SmsCredentialId, string>>>({});

  const connect = useCallback(async (id: ActorId, input: string) => {
    const info = ACTORS.find((actor) => actor.id === id);
    const token = normaliseToken(input);
    if (!info || !token) return "FORMAT" as const;
    const error = await checkActor(info, token);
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

  // Every SMS key looks alike, so a key pasted into the wrong row is easy to
  // miss. A key that already fills another row (or is an actor token) is
  // refused, and each key is verified with a read-only SMS check at LMT.
  const usedElsewhere = useCallback((id: SmsCredentialId, token: string) =>
    Object.values(tokens).includes(token) ||
    Object.entries(smsTokens).some(([other, value]) => other !== id && value === token), [tokens, smsTokens]);

  const saveSms = useCallback(async (id: SmsCredentialId, input: string): Promise<SmsVerifyError | null> => {
    const token = normaliseSmsToken(input);
    if (!token) return "FORMAT";
    if (usedElsewhere(id, token)) return "DUPLICATE";
    const error = await verifySmsKey(id, token, smsTokens.aggregatorA ?? null);
    if (error) return error;
    setSmsTokens((current) => ({ ...current, [id]: token }));
    return null;
  }, [usedElsewhere, smsTokens.aggregatorA]);

  const forgetSms = useCallback((id: SmsCredentialId) => {
    setSmsTokens((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);

  const value = useMemo<Session>(() => {
    const info = ACTORS.find((actor) => actor.id === activeId);
    const token = activeId ? tokens[activeId] : undefined;
    return {
      tokens, active: info && token ? { ...info, token } : null, connect, use, forget,
      smsTokens, saveSms, forgetSms,
    };
  }, [tokens, activeId, connect, use, forget, smsTokens, saveSms, forgetSms]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}
