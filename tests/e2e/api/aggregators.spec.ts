import { expect, test } from "@playwright/test";
import {
  activeName, as, DEMO_AGGREGATOR_IDS, json, OPERATORS, setAggregator, smsCheck, submit, waitForOperators,
} from "../support/api.ts";
import { uniqueSenderId } from "../support/names.ts";

// A14: a verifier allows and withdraws an SMS company for an active name; the
// operators copy the change and their SMS decisions follow.

const A = DEMO_AGGREGATOR_IDS.aggregatorA;
const hasA = (registration: any) => registration.authorisedAggregators.some((a: any) => a.id === A);

async function decisionsFor(request: Parameters<typeof smsCheck>[0], senderId: string) {
  const reasons = new Set<string>();
  for (const operator of OPERATORS) {
    for (const adapter of ["api", "gateway"] as const) {
      const response = await smsCheck(request, adapter, operator, { senderId }, { aggregator: "aggregatorA", client: "clientGood" });
      reasons.add((await json(response, 200)).reason);
    }
  }
  return [...reasons];
}

test("allowing and withdrawing an SMS company reaches every operator", async ({ request }) => {
  const { id, senderId, canonical } = await activeName(request);
  const states = async () => (await json(await as(request, "reviewer-a").get(`/applications/${id}/aggregators`), 200)).aggregators;

  expect((await states()).map((a: any) => [a.displayName, a.authorised, a.pending])).toEqual([
    ["Academic demo aggregator A", false, null],
    ["Academic demo aggregator B", false, null],
  ]);

  const allowed = await json(await setAggregator(request, id, A, true), 201);
  expect(allowed).toMatchObject({ aggregatorId: A, authorised: true, changed: true });
  expect(allowed.transactionHash).toMatch(/^0x[0-9a-f]{64}$/);
  expect((await states()).find((a: any) => a.id === A).authorised).toBe(true);

  // Every operator's copy, then every SMS decision, moves on to the client step.
  await waitForOperators(request, canonical, hasA);
  expect(await decisionsFor(request, senderId)).toEqual(["CLIENT_NOT_AUTHORISED"]);

  // Asking for the state the registry already has signs nothing.
  expect(await json(await setAggregator(request, id, A, true), 201))
    .toEqual({ aggregatorId: A, authorised: true, transactionHash: null, changed: false });

  const withdrawn = await json(await setAggregator(request, id, A, false, "E2E: contract ended"), 201);
  expect(withdrawn).toMatchObject({ authorised: false, changed: true });
  await waitForOperators(request, canonical, (registration) => !hasA(registration));
  expect(await decisionsFor(request, senderId)).toEqual(["AGGREGATOR_NOT_AUTHORISED"]);

  const history = (await json(await as(request, "reviewer-a").get(`/applications/${id}`), 200)).history.map((e: any) => e.action);
  expect(history.slice(-4)).toEqual([
    "AGGREGATOR_CHANGE_PREPARED", "AGGREGATOR_AUTHORISED", "AGGREGATOR_CHANGE_PREPARED", "AGGREGATOR_UNAUTHORISED",
  ]);
});

test("only verifiers manage SMS companies, only for active names, with a reason", async ({ request }) => {
  const { id } = await activeName(request);

  const directory = await json(await as(request, "reviewer-a").get("/aggregators"), 200);
  expect(directory.map((a: any) => a.id)).toEqual(expect.arrayContaining([A, DEMO_AGGREGATOR_IDS.aggregatorB]));

  expect((await as(request, "applicant-a").get("/aggregators")).status()).toBe(403);
  expect((await as(request, "applicant-a").get(`/applications/${id}/aggregators`)).status()).toBe(403);
  expect((await setAggregator(request, id, A, true, "Mine", "applicant-a")).status()).toBe(403);

  const notActive = await submit(request, uniqueSenderId());
  expect((await setAggregator(request, notActive.id, A, true)).status()).toBe(409);

  expect((await setAggregator(request, id, "0x" + "c".repeat(64), true)).status(), "unknown aggregator").toBe(400);
  expect((await setAggregator(request, id, "0x12", true)).status(), "malformed aggregator ID").toBe(400);
  expect((await setAggregator(request, id, A, "yes")).status(), "authorised not a boolean").toBe(400);
  expect((await setAggregator(request, id, A, true, "  ")).status(), "empty reason").toBe(400);
});
