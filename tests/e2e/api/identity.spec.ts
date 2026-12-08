import { expect, test } from "@playwright/test";
import { DEMO_AGGREGATOR_IDS } from "../../../apps/web/src/smsSecrets.ts";
import { as, json } from "../support/api.ts";
import { tokens, type Actor } from "../support/tokens.ts";

// A3: the API says whose token or key it was given, and nothing more.

test("@smoke /session names each actor's role and organisation", async ({ request }) => {
  const expected: Record<Actor, { role: string; organisation: string | null }> = {
    "applicant-a": { role: "applicant", organisation: "demo-a" },
    "applicant-b": { role: "applicant", organisation: "demo-b" },
    "reviewer-a": { role: "reviewer", organisation: null },
    "reviewer-b": { role: "reviewer", organisation: null },
  };
  for (const [actor, identity] of Object.entries(expected) as [Actor, typeof expected[Actor]][]) {
    expect(await json(await as(request, actor).get("/session"), 200)).toEqual({ id: actor, ...identity });
  }
});

test("@smoke /session refuses a missing or unknown token", async ({ request }) => {
  expect((await request.get("/api/session")).status()).toBe(401);
  const unknown = await request.get("/api/session", { headers: { Authorization: `Bearer ${"0".repeat(64)}` } });
  expect(unknown.status()).toBe(401);
});

test("@smoke /v1/sms-identity names the aggregator and client of each key", async ({ request }) => {
  const sms = tokens().sms;
  const identify = async (aggregator?: string, client?: string) => json(await request.get("/api/v1/sms-identity", {
    headers: {
      ...(aggregator ? { Authorization: `Bearer ${aggregator}` } : {}),
      ...(client ? { "X-Client-Authorization": `Bearer ${client}` } : {}),
    },
  }), 200);

  const a = await identify(sms.aggregatorA, sms.clientGood);
  expect(a.aggregator).toEqual({ id: DEMO_AGGREGATOR_IDS.aggregatorA });
  expect(a.client?.id).toMatch(/^[0-9a-f-]{36}$/);

  const b = await identify(sms.aggregatorB, sms.clientOther);
  expect(b.aggregator).toEqual({ id: DEMO_AGGREGATOR_IDS.aggregatorB });
  expect(b.client?.id).not.toBe(a.client.id);

  // Keys in the wrong header are not recognised at all.
  expect(await identify(sms.clientGood, sms.aggregatorA)).toEqual({ aggregator: null, client: null });
  expect(await identify()).toEqual({ aggregator: null, client: null });
});
