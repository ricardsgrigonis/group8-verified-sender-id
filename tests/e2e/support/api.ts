import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";
import { uniqueSenderId } from "./names.ts";
import { tokens, type Actor, type SmsKey } from "./tokens.ts";

export const OPERATORS = ["LMT", "Tele2", "Bite"] as const;
export type Operator = (typeof OPERATORS)[number];

/** Requests to the NestJS API (through the web server's /api) as one of the four actors. */
export function as(request: APIRequestContext, actor: Actor) {
  const headers = { Authorization: `Bearer ${tokens().review[actor]}` };
  return {
    get: (path: string) => request.get(`/api${path}`, { headers }),
    post: (path: string, data: unknown = {}) => request.post(`/api${path}`, { headers, data }),
  };
}

/** The JSON body after checking the status, with the body in the message when it differs. */
export async function json<T = any>(response: APIResponse, status: number): Promise<T> {
  const body = await response.text();
  expect(response.status(), `${response.url()} → ${body}`).toBe(status);
  return JSON.parse(body) as T;
}

export async function submit(request: APIRequestContext, senderId: string, actor: Actor = "applicant-a") {
  return json(await as(request, actor).post("/applications", { senderId }), 201);
}

/** Company check with demo-a's evidence, then approval: ready for the chain. */
export async function approve(request: APIRequestContext, id: string, reviewer: Actor = "reviewer-a") {
  const api = as(request, reviewer);
  await json(await api.post(`/applications/${id}/verification`, { evidenceRef: "fixture:demo-a" }), 201);
  return json(await api.post(`/applications/${id}/decision`, { decision: "APPROVE", reason: "E2E: checked" }), 201);
}

/**
 * Registers on the chain. Like the web interface, it repeats the request when
 * the API answers 503 (confirmation not seen yet); a repeat reuses the
 * transaction the API signed first, so it is never registered twice.
 */
export async function register(request: APIRequestContext, id: string, reviewer: Actor = "reviewer-a") {
  const api = as(request, reviewer);
  for (let attempt = 1; ; attempt++) {
    const response = await api.post(`/applications/${id}/registration`);
    if (response.status() !== 503 || attempt === 5) return json(response, 201);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}

/** A new name taken through the whole review and registered on the chain. */
export async function activeName(request: APIRequestContext) {
  const senderId = uniqueSenderId();
  const submitted = await submit(request, senderId);
  await approve(request, submitted.id);
  const record = await register(request, submitted.id);
  expect(record.status).toBe("ACTIVE");
  return { id: submitted.id as string, senderId, canonical: senderId.toLowerCase(), record };
}

/** The demo aggregators' IDs, as the seed script creates them. */
export { DEMO_AGGREGATOR_IDS } from "../../../apps/web/src/smsSecrets.ts";

/** A verifier allows or withdraws an SMS company for an active name (the panel's API). */
export function setAggregator(
  request: APIRequestContext, applicationId: string, aggregatorId: string, authorised: unknown,
  reason: unknown = "E2E: contract with the SMS company checked", reviewer: Actor = "reviewer-a",
) {
  return as(request, reviewer).post(`/applications/${applicationId}/aggregators/${aggregatorId}`, { authorised, reason });
}

/**
 * Waits until every operator's own registry copy shows the name in the
 * expected state. Waits for the result, not for a fixed time, so the tests
 * stay valid whether operators poll the chain or get notified of changes.
 */
export async function waitForOperators(
  request: APIRequestContext,
  canonical: string,
  matches: (registration: any) => boolean = (registration) => registration.status === "ACTIVE",
) {
  for (const operator of OPERATORS) {
    await expect.poll(async () => {
      const snapshot = await json(await request.get(`/api/v1/operators/${operator}/snapshot`), 200);
      const registration = snapshot.registrations.find((r: any) => r.canonicalSenderId === canonical);
      return Boolean(registration && matches(registration));
    }, { message: `${operator} copy of ${canonical}`, timeout: 45_000, intervals: [1_000] }).toBe(true);
  }
}

/** A well-formed SMS key that belongs to no aggregator or client account. */
const UNKNOWN_SMS_KEY = "e2e-unknown-key-0000000000000000000000000000000000";

/**
 * An SMS check at one operator, through NestJS ("api") or the Node gateway
 * ("gateway"). A key left out sends no header; "unknown" sends a key that no
 * participant owns.
 */
export function smsCheck(
  request: APIRequestContext,
  adapter: "api" | "gateway",
  operator: string,
  body: unknown,
  keys: { aggregator?: SmsKey | "unknown"; client?: SmsKey | "unknown" } = {},
) {
  const sms = tokens().sms;
  const bearer = (key: SmsKey | "unknown") => `Bearer ${key === "unknown" ? UNKNOWN_SMS_KEY : sms[key]}`;
  const headers: Record<string, string> = {};
  if (keys.aggregator) headers.Authorization = bearer(keys.aggregator);
  if (keys.client) headers["X-Client-Authorization"] = bearer(keys.client);
  return request.post(`/${adapter}/v1/operators/${operator}/sms-check`, { headers, data: body });
}
