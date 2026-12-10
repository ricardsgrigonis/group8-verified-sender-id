import assert from "node:assert/strict";
import test from "node:test";
import type { PublicRegistration } from "./api.ts";
import { aggregatorView, copiesDiffer, registrationSignature, type Cells } from "./snapshotCompare.ts";

const A = { id: "0xaa", displayName: "A" };
const B = { id: "0xbb", displayName: "B" };
const registration = (overrides: Partial<PublicRegistration> = {}): PublicRegistration => ({
  canonicalSenderId: "test",
  status: "ACTIVE",
  validUntilEpochSeconds: 2_000,
  authorisedAggregators: [],
  ...overrides,
});
const cells = (lmt: PublicRegistration | null, tele2: PublicRegistration | null, bite: PublicRegistration | null): Cells =>
  ({ LMT: lmt, Tele2: tele2, Bite: bite });

test("identical copies do not differ", () => {
  const same = registration({ authorisedAggregators: [A] });
  assert.equal(copiesDiffer(cells(same, { ...same }, { ...same })), false);
});

test("aggregator order does not make copies differ", () => {
  assert.equal(copiesDiffer(cells(
    registration({ authorisedAggregators: [A, B] }),
    registration({ authorisedAggregators: [B, A] }),
    registration({ authorisedAggregators: [A, B] }),
  )), false);
});

test("a different expiry makes copies differ", () => {
  assert.equal(copiesDiffer(cells(
    registration(),
    registration({ validUntilEpochSeconds: 3_000 }),
    registration(),
  )), true);
});

test("a different status, aggregator list or a missing row makes copies differ", () => {
  assert.equal(copiesDiffer(cells(registration(), registration({ status: "REVOKED" }), registration())), true);
  assert.equal(copiesDiffer(cells(registration({ authorisedAggregators: [A] }), registration(), registration())), true);
  assert.equal(copiesDiffer(cells(registration(), null, registration())), true);
  assert.equal(registrationSignature(null), "missing");
});

test("one aggregator list when the copies that have the name agree", () => {
  const view = aggregatorView(cells(
    registration({ authorisedAggregators: [B, A] }),
    null,
    registration({ authorisedAggregators: [A, B] }),
  ));
  assert.equal(view.kind, "same");
  assert.deepEqual(view.kind === "same" && view.aggregators.map((a) => a.id), ["0xbb", "0xaa"]);
});

test("each operator's own list when the aggregators differ", () => {
  const view = aggregatorView(cells(
    registration({ authorisedAggregators: [A] }),
    registration(),
    null,
  ));
  assert.equal(view.kind, "per-operator");
  if (view.kind !== "per-operator") return;
  assert.deepEqual(view.byOperator.LMT?.map((a) => a.id), ["0xaa"]);
  assert.deepEqual(view.byOperator.Tele2, []);
  assert.equal(view.byOperator.Bite, null);
});

test("no names in any copy gives an empty single list", () => {
  assert.deepEqual(aggregatorView(cells(null, null, null)), { kind: "same", aggregators: [] });
});
