/**
 * Deploy SenderRegistry to the LIVE local Besu QBFT lab using signed zero-fee txs.
 * Not Hardhat's prefunded development node and not a production key workflow.
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Contract, ContractFactory, JsonRpcProvider, Wallet } from "ethers";

const EXPECTED_CHAIN_ID = BigInt(process.env.BESU_EXPECTED_CHAIN_ID ?? "13378");
const RPC = process.env.BESU_RPC_URL ?? "http://besu-lmt:8545";
const ADMIN_KEY_FILE = process.env.BESU_ADMIN_KEY_FILE ?? "/roles/admin.key";
const VERIFIER_KEY_FILE = process.env.BESU_VERIFIER_KEY_FILE ?? "/roles/verifier.key";
const RECORD_FILE = process.env.BESU_DEPLOYMENT_FILE ?? "/deployment/deployment.json";
const ARTIFACT = resolve("packages/contracts/artifacts/contracts/SenderRegistry.sol/SenderRegistry.json");

function requireCondition(value, detail) {
  if (!value) throw new Error(detail);
}

async function loadSigner(file, provider) {
  const raw = (await readFile(file, "utf8")).trim();
  requireCondition(/^(0x)?[a-f\d]{64}$/i.test(raw), "Invalid locally generated signing key file");
  return new Wallet(raw.startsWith("0x") ? raw : `0x${raw}`, provider);
}

async function verifyContract(provider, artifact, address, admin, verifier) {
  requireCondition((await provider.getCode(address)) !== "0x",
    "Recorded contract address has no code on this chain. Do not reuse a stale deployment file.");
  const contract = new Contract(address, artifact.abi, provider);
  const adminRole = await contract.DEFAULT_ADMIN_ROLE();
  const verifierRole = await contract.VERIFIER_ROLE();
  requireCondition(await contract.hasRole(adminRole, admin.address),
    "Admin role is not held by the configured test admin");
  requireCondition(await contract.hasRole(verifierRole, verifier.address),
    "Verifier role is not held by the configured test verifier");
  return contract;
}

async function main() {
  const provider = new JsonRpcProvider(RPC);
  const network = await provider.getNetwork();
  requireCondition(network.chainId === EXPECTED_CHAIN_ID,
    `Expected Besu chain ${EXPECTED_CHAIN_ID}; got ${network.chainId}`);

  const [admin, verifier, artifact] = await Promise.all([
    loadSigner(ADMIN_KEY_FILE, provider),
    loadSigner(VERIFIER_KEY_FILE, provider),
    readFile(ARTIFACT, "utf8").then(JSON.parse),
  ]);
  requireCondition(admin.address !== verifier.address, "Admin and verifier must use separate identities");
  requireCondition(typeof artifact.bytecode === "string" && artifact.bytecode.length > 2,
    "Compile SenderRegistry before deploying; contract artifact has no bytecode");

  let prior;
  try {
    prior = JSON.parse(await readFile(RECORD_FILE, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (prior) {
    requireCondition(prior.chainId === Number(EXPECTED_CHAIN_ID) &&
      prior.adminAddress === admin.address && prior.verifierAddress === verifier.address,
      "Existing deployment record does not match configured chain and identities");
    await verifyContract(provider, artifact, prior.contractAddress, admin, verifier);
    console.log(`PASS: existing SenderRegistry verified at ${prior.contractAddress}`);
    console.log(`  chainId=${prior.chainId} admin=${admin.address} verifier=${verifier.address}`);
    return;
  }

  console.log(`Deploying SenderRegistry to local Besu chain ${EXPECTED_CHAIN_ID}`);
  console.log(`  admin=${admin.address} verifier=${verifier.address}`);
  const factory = new ContractFactory(artifact.abi, artifact.bytecode, admin);
  // Type-0 legacy transaction with *zero* gas price on the free-gas QBFT network.
  // All nodes must use --tx-pool-enable-balance-check=false and --min-gas-price=0.
  const deployed = await factory.deploy(admin.address, verifier.address, {
    type: 0, gasPrice: 0n, gasLimit: 8_000_000n,
  });
  const tx = deployed.deploymentTransaction();
  requireCondition(tx, "Contract factory did not return a deployment transaction");
  const receipt = await tx.wait(1, 120_000);
  requireCondition(receipt && receipt.status === 1 && receipt.contractAddress,
    `SenderRegistry deployment failed or timed out; tx=${tx.hash}`);
  const address = await deployed.getAddress();
  await verifyContract(provider, artifact, address, admin, verifier);

  const record = {
    chainId: Number(EXPECTED_CHAIN_ID),
    contractAddress: address,
    deploymentTransactionHash: tx.hash,
    deploymentBlockNumber: receipt.blockNumber,
    adminAddress: admin.address,
    verifierAddress: verifier.address,
  };
  // Exclusive creation avoids silently overwriting a concurrent successful deployment.
  await writeFile(RECORD_FILE, JSON.stringify(record, null, 2) + "\n",
    { flag: "wx", mode: 0o600 });
  console.log(`PASS: SenderRegistry deployed at ${address}`);
  console.log(`  tx=${tx.hash} block=${receipt.blockNumber} status=1`);
  console.log("  Deployment metadata saved locally; validator keys and role keys remain untracked.");
}

main().catch((error) => {
  console.error("FAIL: Besu SenderRegistry deployment:", error?.message ?? error);
  process.exitCode = 1;
});
