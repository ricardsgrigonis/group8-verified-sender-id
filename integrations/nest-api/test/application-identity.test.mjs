import assert from "node:assert/strict";
import test from "node:test";
import { id } from "ethers";
import { mockKyb } from "../dist/application-identity.js";

const cases = [
  {
    description: "verifies an active organisation and its representative",
    organisation: "demo-a", evidence: "fixture:demo-a",
    businessVerified: true, representationVerified: true,
  },
  {
    description: "rejects evidence for a different stored organisation even when the representative matches",
    organisation: "demo-b", evidence: "fixture:demo-a",
    businessVerified: false, representationVerified: false,
  },
  {
    description: "requires representation even when the active organisation matches",
    organisation: "demo-b", evidence: "fixture:demo-b",
    businessVerified: true, representationVerified: false,
  },
  {
    description: "reports inactive status independently of representation",
    organisation: "demo-a", evidence: "fixture:inactive",
    businessVerified: false, representationVerified: true,
  },
];

for (const scenario of cases) {
  test(scenario.description, () => {
    const check = mockKyb("applicant-a", id(scenario.organisation), scenario.evidence);
    assert.equal(check.evidenceRef, scenario.evidence);
    assert.equal(check.businessVerified, scenario.businessVerified);
    assert.equal(check.representationVerified, scenario.representationVerified);
    assert.equal(check.result, scenario.businessVerified && scenario.representationVerified ? "VERIFIED" : "FAILED");
  });
}
