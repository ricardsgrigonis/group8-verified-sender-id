/**
 * Read REAL deployed SenderRegistry logs from Besu and replay them through
 * the M1 pure operator snapshot reducer. This is a read-only integration test,
 * not yet a durable PostgreSQL synchronizer or authenticated SMS gateway.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Interface, JsonRpcProvider, keccak256, toUtf8Bytes } from "ethers";
import {
  emptyOperatorState, applyRegistryScan, toOperatorSnapshot,
} from "../../sms-policy/src/snapshot.mts";

const EXPECTED_CHAIN_ID = Number(process.env.BESU_EXPECTED_CHAIN_ID ?? "13378");
const RPC = process.env.BESU_RPC_URL ?? "http://besu-lmt:8545";
const RECORD_FILE = process.env.BESU_DEPLOYMENT_FILE ?? "/deployment/deployment.json";
const ARTIFACT = resolve("packages/contracts/artifacts/contracts/SenderRegistry.sol/SenderRegistry.json");
const supported = new Set([
  "SenderRegistered", "AggregatorAuthorizationUpdated", "SenderRevoked",
]);

function decode(log, iface) {
  const parsed = iface.parseLog(log);
  if (!parsed || !supported.has(parsed.name)) return null;
  const pos = {
    blockNumber: log.blockNumber,
    logIndex: log.index,  // ethers v6: index in block (not v5 logIndex)
    blockHash: log.blockHash,
    senderIdKey: String(parsed.args.senderIdKey),
  };
  switch (parsed.name) {
    case "SenderRegistered": {
      const canonicalSenderId = String(parsed.args.canonicalSenderId);
      assert.equal(keccak256(toUtf8Bytes(canonicalSenderId)).toLowerCase(),
        pos.senderIdKey.toLowerCase(), "Sender ID key differs from canonical event name");
      return { ...pos, kind: "SenderRegistered",
        canonicalSenderId, organisationId: String(parsed.args.organisationId),
        validUntilEpochSeconds: Number(parsed.args.validUntil) };
    }
    case "AggregatorAuthorizationUpdated":
      return { ...pos, kind: "AggregatorAuthorizationUpdated",
        aggregatorId: String(parsed.args.aggregatorId),
        authorised: Boolean(parsed.args.authorised) };
    case "SenderRevoked":
      return { ...pos, kind: "SenderRevoked" };
    default:
      throw new Error("Unsupported contract event");
  }
}

async function main() {
  const [record, artifact] = await Promise.all([
    readFile(RECORD_FILE, "utf8").then(JSON.parse),
    readFile(ARTIFACT, "utf8").then(JSON.parse),
  ]);
  assert.equal(record.chainId, EXPECTED_CHAIN_ID);
  const provider = new JsonRpcProvider(RPC);
  assert.equal(Number((await provider.getNetwork()).chainId), EXPECTED_CHAIN_ID);
  assert.notEqual(await provider.getCode(record.contractAddress), "0x",
    "Recorded registry is absent from the active chain");

  const tipNumber = await provider.getBlockNumber();
  const tip = await provider.getBlock(tipNumber);
  assert.ok(tip?.hash);
  const raw = await provider.getLogs({
    address: record.contractAddress,
    fromBlock: record.deploymentBlockNumber,
    toBlock: tipNumber,
  });
  const iface = new Interface(artifact.abi);
  const events = [];
  const knownBlockHashes = new Map();
  for (const log of raw) {
    assert.equal(log.address.toLowerCase(), record.contractAddress.toLowerCase());
    assert.equal(log.removed, false, "Removed log must never enter a QBFT snapshot");
    const expected = knownBlockHashes.get(log.blockNumber) ??
      (await provider.getBlock(log.blockNumber))?.hash;
    assert.ok(expected && expected.toLowerCase() === log.blockHash.toLowerCase(),
      "Log block hash is inconsistent with the active chain");
    knownBlockHashes.set(log.blockNumber, expected);
    const event = decode(log, iface);
    if (event) events.push(event);
  }
  assert.ok(events.some((e) => e.kind === "SenderRegistered"),
    "No SenderRegistered event found; run besu-contract-smoke first");
  assert.ok(events.some((e) => e.kind === "AggregatorAuthorizationUpdated"),
    "No aggregator permission event found; run besu-contract-smoke first");
  assert.ok(events.some((e) => e.kind === "SenderRevoked"),
    "No SenderRevoked event found; run besu-contract-smoke first");

  const options = {
    chainId: EXPECTED_CHAIN_ID,
    registryAddress: record.contractAddress,
    fromBlock: 0,
    toBlock: tipNumber,
    previousBlockHash: null,
    toBlockHash: tip.hash,
    syncedAtEpochSeconds: Math.floor(Date.now() / 1000),
    events,
  };
  for (const operatorId of ["LMT", "Tele2", "Bite"]) {
    const initial = emptyOperatorState(operatorId, EXPECTED_CHAIN_ID, record.contractAddress);
    const state = applyRegistryScan(initial, options);
    const snapshot = toOperatorSnapshot(state, []);
    assert.ok(snapshot && snapshot.blockNumber === tipNumber);
    assert.ok(snapshot.registrations.some((r) => r.status === "REVOKED"),
      "Expected at least one revoked synthetic sender from live contract smoke");
    assert.deepEqual(snapshot.clientGrants, [], "Client grant data is never inferred from chain logs");
    console.log(`  ${operatorId}: snapshot block ${snapshot.blockNumber}, ${snapshot.registrations.length} senders`);
  }
  console.log(`PASS: decoded ${events.length} real Besu registry events into independent operator snapshots.`);
  console.log("  Read-only replay: not yet saved to PostgreSQL; no client authentication implied.");
}

main().catch((error) => {
  console.error("FAIL: live Besu event projection:", error?.message ?? error);
  process.exitCode = 1;
});
