import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { keccak256, toUtf8Bytes } from "ethers";

// The web interface checks pasted aggregator keys against the two demo
// aggregator IDs this folder's seed script creates. It cannot compute them
// (no ethers in the browser bundle), so it keeps a copy. This fails when the
// seed labels and that copy drift apart; change both together.
//
// It lives in test/ and runs with this folder's own dependencies
// (pnpm --dir apps/sms-gateway test), because it needs ethers.
const here = new URL(".", import.meta.url);

test("the web interface's demo aggregator IDs match the seed script", () => {
  const seed = readFileSync(new URL("../seed-fixture.mjs", here), "utf8");
  const web = readFileSync(new URL("../../web/src/smsSecrets.ts", here), "utf8");
  for (const [row, label] of [["aggregatorA", "Group8 Demo Aggregator A"], ["aggregatorB", "Group8 Demo Aggregator B"]]) {
    assert.ok(seed.includes(`keccak256(toUtf8Bytes("${label}"))`), `seed-fixture.mjs no longer derives ${row} from "${label}"`);
    const copy = new RegExp(`${row}: "(0x[0-9a-f]{64})"`).exec(web)?.[1];
    assert.equal(copy, keccak256(toUtf8Bytes(label)), `apps/web/src/smsSecrets.ts ${row}`);
  }
});

// The same for the two demo client accounts: pasted client keys are checked
// against these IDs, which the seed script sets as fixed values.
test("the web interface's demo client account IDs match the seed script", () => {
  const seed = readFileSync(new URL("../seed-fixture.mjs", here), "utf8");
  const web = readFileSync(new URL("../../web/src/smsSecrets.ts", here), "utf8");
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const ids = [];
  for (const row of ["clientGood", "clientOther"]) {
    const seeded = new RegExp(`const ${row} = "(${uuid})";`).exec(seed)?.[1];
    assert.ok(seeded, `seed-fixture.mjs no longer sets ${row} to a fixed lower-case UUID`);
    assert.equal(new RegExp(`${row}: "(${uuid})"`).exec(web)?.[1], seeded, `apps/web/src/smsSecrets.ts ${row}`);
    ids.push(seeded);
  }
  assert.notEqual(ids[0], ids[1]);
});
