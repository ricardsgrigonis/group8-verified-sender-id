import { expect, test } from "@playwright/test";
import { approve, register, submit, waitForOperators } from "../support/api.ts";
import { uniqueSenderId } from "../support/names.ts";

// A15: how long a registration takes from the verifier's request to all three
// operators' copies: signing, the block, and each sync worker noticing it.
// Recorded with the results as a baseline, so a later change of how operators
// learn about changes (polling today, notifications later) can be compared.
// The limit only catches an operator that does not catch up at all.

test("a registration reaches every operator's copy, and the time is recorded", async ({ request }, testInfo) => {
  const senderId = uniqueSenderId();
  const { id } = await submit(request, senderId);
  await approve(request, id);

  const started = Date.now();
  await register(request, id);
  const confirmed = Date.now() - started;
  await waitForOperators(request, senderId.toLowerCase());
  const total = Date.now() - started;

  const result = { confirmedMs: confirmed, allOperatorsMs: total, measuredAt: new Date().toISOString() };
  testInfo.annotations.push({ type: "propagation", description: `confirmed ${confirmed} ms, all operators ${total} ms` });
  await testInfo.attach("propagation.json", { body: JSON.stringify(result), contentType: "application/json" });
  console.log(`[propagation] confirmed on the chain after ${confirmed} ms, in all three operator copies after ${total} ms`);
  expect(total).toBeLessThan(60_000);
});
