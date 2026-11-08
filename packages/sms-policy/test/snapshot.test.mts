import test from "node:test";
import assert from "node:assert/strict";
import { evaluateSms } from "../src/evaluate.mts";
import { emptyOperatorState, applyRegistryScan, toOperatorSnapshot } from "../src/snapshot.mts";

const H0 = `0x${"00".repeat(32)}`;
const H1 = `0x${"11".repeat(32)}`;
const H2 = `0x${"22".repeat(32)}`;
const H3 = `0x${"33".repeat(32)}`;
const SENDER_KEY = `0x${"ab".repeat(32)}`;
const REGISTRY_ADDRESS = `0x${"cd".repeat(20)}`;
const NOW = 1_800_000_000;
const initial = () => emptyOperatorState("LMT", 13378, REGISTRY_ADDRESS);
const registered = (blockNumber = 1, blockHash = H1) => ({
  kind: "SenderRegistered" as const, senderIdKey: SENDER_KEY,
  canonicalSenderId: "csdd", organisationId: "ORG_A", validUntilEpochSeconds: NOW + 1000,
  blockNumber, logIndex: 0, blockHash,
});
const aggregator = (authorised = true, blockNumber = 2, blockHash = H2) => ({
  kind: "AggregatorAuthorizationUpdated" as const, senderIdKey: SENDER_KEY,
  aggregatorId: "AGGREGATOR_A", authorised, blockNumber, logIndex: 0, blockHash,
});
const revoke = (blockNumber = 3, blockHash = H3) => ({
  kind: "SenderRevoked" as const, senderIdKey: SENDER_KEY, blockNumber, logIndex: 0, blockHash,
});
const batch = (
  fromBlock: number, toBlock: number, previousBlockHash: string | null,
  toBlockHash: string, events: readonly ReturnType<typeof registered | typeof aggregator | typeof revoke>[] = [],
  syncedAtEpochSeconds = NOW,
) => ({ chainId: 13378, registryAddress: REGISTRY_ADDRESS, fromBlock, toBlock,
  previousBlockHash, toBlockHash, events, syncedAtEpochSeconds });
const grants = [{ canonicalSenderId: "csdd", organisationId: "ORG_A",
  aggregatorId: "AGGREGATOR_A", clientAccountId: "CLIENT_1", active: true }];
const attempt = { senderId: "CSDD", authenticatedAggregator: { id: "AGGREGATOR_A" },
  authenticatedClient: { id: "CLIENT_1" } };
const evaluate = (s: ReturnType<typeof initial>, nowEpochSeconds = NOW) => evaluateSms({
  operatorId: s.operatorId, snapshot: toOperatorSnapshot(s, grants), attempt,
  nowEpochSeconds, maxSnapshotAgeSeconds: 60,
});

function withRegistration() {
  const scanned = applyRegistryScan(initial(), batch(0, 1, null, H1, [registered()]));
  return applyRegistryScan(scanned, batch(2, 2, H1, H2, [aggregator()]));
}

test("cannot evaluate messages before the operator has scanned genesis", () => {
  assert.equal(toOperatorSnapshot(initial(), grants), null);
  assert.equal(evaluate(initial()).reason, "SNAPSHOT_UNAVAILABLE");
});

test("a registration and route event produce an allow decision with independent client grant", () => {
  const s = withRegistration();
  assert.equal(s.lastScannedBlock, 2);
  assert.deepEqual(s.registrationsByKey[SENDER_KEY]?.authorisedAggregatorIds, ["AGGREGATOR_A"]);
  assert.equal(evaluate(s).reason, "ALLOWED");
});

test("a finalised chain revocation blocks after the specific operator applies it", () => {
  const prior = withRegistration();
  assert.equal(evaluate(prior).action, "ALLOW");
  const after = applyRegistryScan(prior, batch(3, 3, H2, H3, [revoke()], NOW + 2));
  assert.equal(evaluate(after, NOW + 2).reason, "SENDER_REVOKED");
  assert.equal(evaluate(prior, NOW + 2).reason, "ALLOWED");
});

test("two operators can lag independently despite the same finalised chain state", () => {
  const lmt = withRegistration();
  const tele2 = emptyOperatorState("Tele2", 13378, REGISTRY_ADDRESS);
  const t1 = applyRegistryScan(tele2, batch(0, 1, null, H1, [registered()]));
  const t2 = applyRegistryScan(t1, batch(2, 2, H1, H2, [aggregator()]));
  const lmtRevoked = applyRegistryScan(lmt, batch(3, 3, H2, H3, [revoke()], NOW + 1));
  const check = (s: typeof lmt) => evaluateSms({ operatorId: s.operatorId,
    snapshot: toOperatorSnapshot(s, grants), attempt, nowEpochSeconds: NOW + 1,
    maxSnapshotAgeSeconds: 60 });
  assert.equal(check(lmtRevoked).reason, "SENDER_REVOKED");
  assert.equal(check(t2).reason, "ALLOWED");
  assert.equal(check(t2).snapshotBlockNumber, 2);
  assert.equal(check(lmtRevoked).snapshotBlockNumber, 3);
  assert.equal(check(t2).operatorId, "Tele2");
  assert.equal(evaluateSms({ operatorId: "Tele2", snapshot: toOperatorSnapshot(t2, grants),
    attempt, nowEpochSeconds: NOW + 61, maxSnapshotAgeSeconds: 60 }).reason, "SNAPSHOT_STALE");
});

test("an empty scan updates the freshness heartbeat without inventing registry events", () => {
  const s = withRegistration();
  const next = applyRegistryScan(s, batch(3, 3, H2, H3, [], NOW + 30));
  assert.equal(next.registrationsByKey[SENDER_KEY]?.status, "ACTIVE");
  assert.equal(evaluate(next, NOW + 89).reason, "ALLOWED");
});

test("does not accept gaps or repeated scans after committing a cursor", () => {
  const s = withRegistration();
  assert.throws(() => applyRegistryScan(s, batch(4, 4, H2, H3)), /cursor/);
  assert.throws(() => applyRegistryScan(s, batch(2, 2, H1, H2, [aggregator()])), /cursor/);
});

test("rejects wrong chain or registry contract even with plausible events", () => {
  const s = withRegistration();
  assert.throws(() => applyRegistryScan(s, { ...batch(3, 3, H2, H3, [revoke()]), chainId: 1 }), /chain/);
  assert.throws(() => applyRegistryScan(s, { ...batch(3, 3, H2, H3, [revoke()]), registryAddress: `0x${"ef".repeat(20)}` }), /chain/);
});

test("detects tip hash changes instead of silently accepting a Besu history mismatch", () => {
  const s = withRegistration();
  assert.throws(() => applyRegistryScan(s, batch(3, 3, H1, H3, [revoke()])), /parent hash/);
  assert.throws(() => applyRegistryScan(s, batch(3, 3, H2, H1, [revoke()])), /hash differs/);
});

test("rejects logs outside scan and log duplicates or reversed ordering", () => {
  const s = withRegistration();
  assert.throws(() => applyRegistryScan(s, batch(3, 3, H2, H3, [revoke(4, H3)])), /outside/);
  const r1 = { ...revoke(), logIndex: 1 };
  const r0 = { ...revoke(), logIndex: 0 };
  assert.throws(() => applyRegistryScan(s, batch(3, 3, H2, H3, [r1, r0])), /order/);
  assert.throws(() => applyRegistryScan(s, batch(3, 3, H2, H3, [r0, r0])), /order/);
});

test("refuses duplicate and malformed on-chain registration events", () => {
  const s = applyRegistryScan(initial(), batch(0, 1, null, H1, [registered()]));
  const dupe = { ...registered(2, H2), senderIdKey: `0x${"ef".repeat(32)}`, canonicalSenderId: "csdd" };
  assert.throws(() => applyRegistryScan(s, batch(2, 2, H1, H2, [dupe])), /duplicate/);
  const invalid = { ...registered(2, H2), senderIdKey: `0x${"ee".repeat(32)}`, canonicalSenderId: "CsDd" };
  assert.throws(() => applyRegistryScan(s, batch(2, 2, H1, H2, [invalid])), /duplicate/);
});

test("cannot authorise an aggregator on an unknown sender or revoke twice", () => {
  assert.throws(() => applyRegistryScan(initial(), batch(0, 2, null, H2, [aggregator()])), /unknown/);
  const s = withRegistration();
  const revoked = applyRegistryScan(s, batch(3, 3, H2, H3, [revoke()]));
  assert.throws(() => applyRegistryScan(revoked, batch(4, 4, H3, H0, [revoke(4, H0)])), /already revoked/);
});

test("aggregator authorisation updates are reversible and do not change client grants", () => {
  const s = withRegistration();
  const updated = applyRegistryScan(s, batch(3, 3, H2, H3, [aggregator(false, 3, H3)]));
  assert.deepEqual(updated.registrationsByKey[SENDER_KEY]?.authorisedAggregatorIds, []);
  assert.equal(evaluate(updated, NOW).reason, "AGGREGATOR_NOT_AUTHORISED");
  assert.equal(grants[0]?.active, true);
});

test("client grants come from a separate trusted store, not from chain events", () => {
  const s = withRegistration();
  const noClient = toOperatorSnapshot(s, []);
  assert.equal(evaluateSms({ operatorId: "LMT", snapshot: noClient, attempt,
    nowEpochSeconds: NOW, maxSnapshotAgeSeconds: 60 }).reason, "CLIENT_NOT_AUTHORISED");
});

test("a failed batch never mutates the previously persisted operator state", () => {
  const s = withRegistration();
  const saved = structuredClone(s);
  assert.throws(() => applyRegistryScan(s, batch(3, 3, H2, H3, [revoke(), revoke()])), /order/);
  assert.deepEqual(s, saved);
});
