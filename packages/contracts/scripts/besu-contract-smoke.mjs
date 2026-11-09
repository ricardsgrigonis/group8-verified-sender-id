/**
 * LIVE Besu QBFT contract checks: signed zero-fee transactions, role controls,
 * canonical uniqueness, aggregator route and revocation, not mocked Hardhat.
 *
 * Uses disposable test Sender IDs generated for this run. The resulting chain
 * records are intentionally persistent. Do not run on public or production RPC.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Contract, JsonRpcProvider, Wallet, keccak256, toUtf8Bytes } from "ethers";

const EXPECTED_CHAIN_ID = BigInt(process.env.BESU_EXPECTED_CHAIN_ID ?? "13378");
const RPC = process.env.BESU_RPC_URL ?? "http://besu-lmt:8545";
const ARTIFACT = resolve("packages/contracts/artifacts/contracts/SenderRegistry.sol/SenderRegistry.json");
const ADMIN_KEY_FILE = process.env.BESU_ADMIN_KEY_FILE ?? "/roles/admin.key";
const VERIFIER_KEY_FILE = process.env.BESU_VERIFIER_KEY_FILE ?? "/roles/verifier.key";
const RECORD_FILE = process.env.BESU_DEPLOYMENT_FILE ?? "/deployment/deployment.json";

async function roleSigner(path, provider) {
  const raw = (await readFile(path, "utf8")).trim();
  assert.match(raw, /^(0x)?[a-f\d]{64}$/i);
  return new Wallet(raw.startsWith("0x") ? raw : `0x${raw}`, provider);
}

async function mined(transactionPromise, eventName, contract) {
  const tx = await transactionPromise;
  const receipt = await tx.wait(1, 120_000);
  assert.ok(receipt && receipt.status === 1, `Transaction failed: ${tx.hash}`);
  assert.ok(receipt.logs.some((log) => {
    try {
      return contract.interface.parseLog(log)?.name === eventName;
    } catch {
      return false;
    }
  }), `Expected ${eventName} event in tx ${tx.hash}`);
  console.log(`  ${eventName}: tx=${tx.hash} block=${receipt.blockNumber}`);
  return receipt;
}

async function main() {
  const [record, artifact] = await Promise.all([
    readFile(RECORD_FILE, "utf8").then(JSON.parse),
    readFile(ARTIFACT, "utf8").then(JSON.parse),
  ]);
  const provider = new JsonRpcProvider(RPC);
  const network = await provider.getNetwork();
  assert.equal(network.chainId, EXPECTED_CHAIN_ID, "Wrong Besu chain ID");
  assert.equal(record.chainId, Number(EXPECTED_CHAIN_ID), "Wrong deployment chain ID");
  assert.notEqual(await provider.getCode(record.contractAddress), "0x",
    "No deployed SenderRegistry bytecode at the recorded address");
  const admin = await roleSigner(ADMIN_KEY_FILE, provider);
  const verifier = await roleSigner(VERIFIER_KEY_FILE, provider);
  assert.equal(admin.address, record.adminAddress);
  assert.equal(verifier.address, record.verifierAddress);
  const contract = new Contract(record.contractAddress, artifact.abi, verifier);
  assert.equal(await contract.hasRole(await contract.VERIFIER_ROLE(), verifier.address), true);
  assert.equal(await contract.hasRole(await contract.DEFAULT_ADMIN_ROLE(), admin.address), true);

  const sender = `TST${randomBytes(4).toString("hex")}`.toUpperCase(); // 11 ASCII chars
  const lower = sender.toLowerCase();
  const organisationId = keccak256(toUtf8Bytes(`academic-org:${sender}`));
  const aggregatorA = keccak256(toUtf8Bytes(`academic-aggregator-a:${sender}`));
  const aggregatorB = keccak256(toUtf8Bytes(`academic-aggregator-b:${sender}`));
  const currentBlock = await provider.getBlock("latest");
  assert.ok(currentBlock);
  const validUntil = currentBlock.timestamp + 3600;
  const zeroFee = { type: 0, gasPrice: 0n, gasLimit: 500_000n };

  // A different account with DEFAULT_ADMIN_ROLE is not automatically a verifier.
  await assert.rejects(
    async () => contract.connect(admin).getFunction("registerSender")
      .estimateGas(sender, organisationId, validUntil),
    "Non-verifier must not be permitted to register sender IDs",
  );

  await mined(
    contract.registerSender(sender, organisationId, validUntil, zeroFee),
    "SenderRegistered", contract,
  );
  const registration = await contract.getRegistration(lower);
  assert.equal(registration.canonicalSenderId, lower);
  assert.equal(registration.organisationId.toLowerCase(), organisationId.toLowerCase());
  assert.equal(registration.status, 1n);
  assert.equal(await contract.isActive(lower), true);
  await assert.rejects(
    async () => contract.getFunction("registerSender")
      .estimateGas(lower, organisationId, validUntil),
    "Case-folded duplicate sender registration must revert",
  );

  assert.equal(await contract.isAggregatorAuthorized(sender, aggregatorA), false);
  await mined(
    contract.setAggregatorAuthorization(sender, aggregatorA, true, zeroFee),
    "AggregatorAuthorizationUpdated", contract,
  );
  assert.equal(await contract.isAggregatorAuthorized(lower, aggregatorA), true);
  assert.equal(await contract.isAggregatorAuthorized(lower, aggregatorB), false);

  await mined(contract.revokeSender(lower, zeroFee), "SenderRevoked", contract);
  assert.equal(await contract.isActive(sender), false);
  assert.equal(await contract.isAggregatorAuthorized(sender, aggregatorA), false);
  assert.equal((await contract.getRegistration(sender)).status, 2n);
  await assert.rejects(
    async () => contract.getFunction("registerSender")
      .estimateGas(sender, organisationId, validUntil),
    "A revoked sender remains permanently reserved",
  );
  console.log(`PASS: live Besu SenderRegistry transactions and role checks (chain ${network.chainId}).`);
  console.log(`  testSender=${sender} status=REVOKED; network and contract persisted`);
}

main().catch((error) => {
  console.error("FAIL: live Besu SenderRegistry smoke:", error?.message ?? error);
  process.exitCode = 1;
});
