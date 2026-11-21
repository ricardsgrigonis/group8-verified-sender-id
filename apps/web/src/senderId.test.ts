import assert from "node:assert/strict";
import test from "node:test";
import { canonicalSenderId, checkSenderId, isValidSenderId } from "./senderId.ts";

// Same cases the contract profile accepts and rejects.
test("accepts names that match the contract profile", () => {
  for (const name of ["CSDD", "csdd", "Swedbank", "CSDD-LV", "LV Pasts", "A1B", "abcdefghijk"]) {
    assert.equal(isValidSenderId(name), true, name);
  }
});

test("rejects names outside the contract profile", () => {
  for (const name of ["", "ab", "abcdefghijkl", "ábc", "csdd!", "-csdd", "csdd-", " csdd", "123", "12 34"]) {
    assert.equal(isValidSenderId(name), false, name);
  }
});

test("reports each rule separately", () => {
  assert.deepEqual(checkSenderId("-12"), { length: true, characters: true, edges: false, letter: false });
  assert.deepEqual(checkSenderId("Šis"), { length: true, characters: false, edges: false, letter: true });
});

test("canonical form is case-insensitive", () => {
  assert.equal(canonicalSenderId("SwedBank"), "swedbank");
});
