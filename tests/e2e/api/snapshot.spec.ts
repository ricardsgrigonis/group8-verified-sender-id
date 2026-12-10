import { expect, test } from "@playwright/test";
import { DEMO_AGGREGATOR_IDS, json, OPERATORS } from "../support/api.ts";
import { seededSender } from "../support/tokens.ts";

// A13: each operator's public registry copy (what "Reģistra kopijas" shows).

test("each operator's copy is fresh and shows the seeded name with its aggregator", async ({ request }) => {
  for (const operator of OPERATORS) {
    const response = await request.get(`/api/v1/operators/${operator}/snapshot`);
    expect(response.headers()["cache-control"], operator).toContain("no-store");
    const snapshot = await json(response, 200);
    expect(snapshot, operator).toMatchObject({ operatorId: operator, available: true, fresh: true });
    // The limit is a sandbox setting (MAX_SNAPSHOT_AGE_SECONDS, 60 by default).
    expect(snapshot.maxAgeSeconds, operator).toBeGreaterThan(0);
    expect(snapshot.blockNumber, operator).toBeGreaterThanOrEqual(0);
    expect(snapshot.ageSeconds, operator).toBeLessThanOrEqual(snapshot.maxAgeSeconds);
    expect(snapshot.registrationCount, operator).toBeGreaterThanOrEqual(1);

    const seeded = snapshot.registrations.find((r: any) => r.canonicalSenderId === seededSender().toLowerCase());
    expect(seeded, operator).toMatchObject({
      status: "ACTIVE",
      authorisedAggregators: [{ id: DEMO_AGGREGATOR_IDS.aggregatorA, displayName: "Academic demo aggregator A" }],
    });
  }
});

test("a copy holds chain data only, never client accounts or their permissions", async ({ request }) => {
  for (const operator of OPERATORS) {
    const text = await (await request.get(`/api/v1/operators/${operator}/snapshot`)).text();
    expect(text.toLowerCase(), operator).not.toContain("client");
    expect(text.toLowerCase(), operator).not.toContain("grant");
  }
});

test("an unknown operator has no copy", async ({ request }) => {
  expect(await json(await request.get("/api/v1/operators/Telia/snapshot"), 404)).toEqual({ error: "UNKNOWN_OPERATOR" });
});
