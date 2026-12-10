import { expect, test } from "@playwright/test";
import { activeName, json, OPERATORS, smsCheck, waitForOperators } from "../support/api.ts";
import { seededSender, type SmsKey } from "../support/tokens.ts";

// A12: the demonstration's SMS decisions at all three operators, through both
// SMS adapters (NestJS under /api and the Node gateway under /gateway), which
// must decide the same way.

let registeredWithoutAggregator: string;

test.beforeAll(async ({ request }) => {
  // A name that is active on the chain, but no SMS company may send with it.
  const { senderId, canonical } = await activeName(request);
  registeredWithoutAggregator = senderId;
  await waitForOperators(request, canonical);
});

type Row = {
  title: string;
  sender: () => string;
  aggregator: SmsKey;
  client: SmsKey;
  expected: { action: "ALLOW" | "BLOCK"; reason: string };
};

const rows: Row[] = [
  {
    title: "the seeded name, its aggregator and a client with permission is allowed",
    sender: seededSender, aggregator: "aggregatorA", client: "clientGood",
    expected: { action: "ALLOW", reason: "ALLOWED" },
  },
  {
    title: "a client without permission for the name is blocked",
    sender: seededSender, aggregator: "aggregatorA", client: "clientOther",
    expected: { action: "BLOCK", reason: "CLIENT_NOT_AUTHORISED" },
  },
  {
    title: "an aggregator not authorised for the name is blocked",
    sender: seededSender, aggregator: "aggregatorB", client: "clientGood",
    expected: { action: "BLOCK", reason: "AGGREGATOR_NOT_AUTHORISED" },
  },
  {
    title: "a name that is not registered is blocked",
    sender: () => "SWEDBANK", aggregator: "aggregatorA", client: "clientGood",
    expected: { action: "BLOCK", reason: "SENDER_NOT_REGISTERED" },
  },
  {
    title: "a registered name without an authorised aggregator is blocked",
    sender: () => registeredWithoutAggregator, aggregator: "aggregatorA", client: "clientGood",
    expected: { action: "BLOCK", reason: "AGGREGATOR_NOT_AUTHORISED" },
  },
];

for (const row of rows) {
  test(`@smoke ${row.title}, at every operator, through both adapters`, async ({ request }) => {
    for (const operator of OPERATORS) {
      const decisions = [];
      for (const adapter of ["api", "gateway"] as const) {
        const response = await smsCheck(request, adapter, operator, { senderId: row.sender() }, row);
        const decision = await json(response, 200);
        expect(decision, `${adapter} at ${operator}`).toMatchObject({ ...row.expected, operatorId: operator });
        expect(decision.snapshotBlockNumber, `${adapter} at ${operator}`).toEqual(expect.any(Number));
        decisions.push({ action: decision.action, reason: decision.reason });
      }
      // The snapshot block may move between the two calls; the decision may not.
      expect(decisions[0], `NestJS and the Node gateway at ${operator}`).toEqual(decisions[1]);
    }
  });
}

// The two identities are proven only by their keys. The seeded name is active
// with an authorised aggregator, so the decision gets as far as each key.
const unauthenticated = [
  { title: "no aggregator key", keys: { client: "clientGood" }, reason: "AGGREGATOR_UNAUTHENTICATED" },
  { title: "an unknown aggregator key", keys: { aggregator: "unknown", client: "clientGood" }, reason: "AGGREGATOR_UNAUTHENTICATED" },
  { title: "no client key", keys: { aggregator: "aggregatorA" }, reason: "CLIENT_UNAUTHENTICATED" },
  { title: "an unknown client key", keys: { aggregator: "aggregatorA", client: "unknown" }, reason: "CLIENT_UNAUTHENTICATED" },
] as const;

test("a missing or unknown key is blocked as unauthenticated, at every operator, through both adapters", async ({ request }) => {
  for (const row of unauthenticated) {
    for (const operator of OPERATORS) {
      for (const adapter of ["api", "gateway"] as const) {
        const response = await smsCheck(request, adapter, operator, { senderId: seededSender() }, row.keys);
        const decision = await json(response, 200);
        expect(decision, `${row.title}: ${adapter} at ${operator}`).toMatchObject({ action: "BLOCK", reason: row.reason, operatorId: operator });
      }
    }
  }
});

test("@smoke malformed SMS checks are refused by both adapters", async ({ request }) => {
  const keys = { aggregator: "aggregatorA", client: "clientGood" } as const;
  for (const adapter of ["api", "gateway"] as const) {
    const unknownOperator = await smsCheck(request, adapter, "Telia", { senderId: seededSender() }, keys);
    expect(unknownOperator.status(), `${adapter}: unknown operator`).toBe(404);
    // Identities come only from the keys, never from the request body.
    const claimed = await smsCheck(request, adapter, "LMT", { senderId: seededSender(), clientAccountId: "x" }, keys);
    expect(claimed.status(), `${adapter}: extra body field`).toBe(400);
  }
  // NestJS also insists on a JSON content type.
  const plain = await request.post("/api/v1/operators/LMT/sms-check", {
    headers: { "Content-Type": "text/plain" },
    data: JSON.stringify({ senderId: seededSender() }),
  });
  expect(plain.status()).toBe(415);
});
