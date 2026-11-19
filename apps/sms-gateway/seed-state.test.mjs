import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { prepareSmsFixture } from "./seed-state.mjs";

const deployment = { chainId: 13378, contractAddress: "0x" + "ab".repeat(20) };
const oldFixture = { ...deployment, senderId: "G8OLD" };
const files = {
  "fixture.json": JSON.stringify(oldFixture),
  "credentials.json": "{}",
  "secrets.json": "{}",
};

async function directory(t, names = []) {
  const dir = await mkdtemp(join(tmpdir(), "sms-seed-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const name of names) await writeFile(join(dir, name), files[name]);
  return dir;
}

test("only one seed can start and an interrupted seed cannot restart chain writes", async t => {
  const dir = await directory(t);
  const results = await Promise.allSettled(["G8FIRST", "G8SECOND"].map(id => prepareSmsFixture(dir, deployment, id)));
  assert.equal(results.filter(result => result.status === "fulfilled" && result.value === null).length, 1);
  const marker = JSON.parse(await readFile(join(dir, "seed-started.json"), "utf8"));
  assert.equal(marker.senderId, results[0].status === "fulfilled" ? "G8FIRST" : "G8SECOND");
  await assert.rejects(prepareSmsFixture(dir, deployment, "G8RETRY"), /Incomplete SMS fixture/);
});

test("a complete pre-M2 fixture is retained and must belong to this deployment", async t => {
  const dir = await directory(t, Object.keys(files));
  assert.deepEqual(await prepareSmsFixture(dir, deployment, "G8NEW"), oldFixture);
  await assert.rejects(prepareSmsFixture(dir, { ...deployment, chainId: 1 }, "G8NEW"), /another chain/);
  assert.deepEqual((await readdir(dir)).sort(), Object.keys(files).sort());
});

test("every partial legacy fixture stops before a new seed attempt", async t => {
  const names = Object.keys(files);
  for (const present of [...names.map(name => [name]), ...names.map(missing => names.filter(name => name !== missing))]) {
    const dir = await directory(t, present);
    await assert.rejects(prepareSmsFixture(dir, deployment, "G8NEW"), /Incomplete SMS fixture/);
    assert.deepEqual((await readdir(dir)).sort(), present.sort());
    for (const name of present) assert.equal(await readFile(join(dir, name), "utf8"), files[name]);
  }
});
