/**
 * One-time local academic demonstration fixture.
 * Creates an ACTIVE synthetic on-chain Sender ID, an authorised aggregator
 * route and two off-chain client accounts (only one granted). Generates four
 * independent bearer tokens; stores only SHA-256 digests in the API's file.
 *
 * Never run against production Besu or real customers. Never commit outputs.
 */
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { Contract, JsonRpcProvider, Wallet, keccak256, toUtf8Bytes } from "./chain-ethers.mjs";
import { runPsql } from "./postgres.mjs";

const RPC = process.env.BESU_RPC_URL ?? "http://besu-lmt:8545";
const CHAIN = BigInt(process.env.BESU_EXPECTED_CHAIN_ID ?? "13378");
const DEPLOYMENT = process.env.BESU_DEPLOYMENT_FILE ?? "/deployment/deployment.json";
const VERIFIER_KEY = process.env.BESU_VERIFIER_KEY_FILE ?? "/roles/verifier.key";
const FIXTURE_DIR = process.env.SMS_FIXTURE_DIR ?? "/fixture/api";
const ARTIFACT = resolve("packages/contracts/artifacts/contracts/SenderRegistry.sol/SenderRegistry.json");
const token = () => randomBytes(32).toString("base64url");
const sha256 = (secret) => createHash("sha256").update(secret).digest("hex");

function assert(condition, why) {
  if (!condition) throw new Error(why);
}
function trustedSql(value) {
  // These values originate exclusively from crypto-generated, regex-validated
  // test identities. SQL interpolation never includes caller-supplied strings.
  assert(typeof value === "string" && /^[0-9A-Za-z\-x]+$/.test(value),
    "Unexpected synthetic test identity");
  return "'" + value + "'";
}

async function main() {
  const [deployment, artifact, key] = await Promise.all([
    readFile(DEPLOYMENT, "utf8").then(JSON.parse),
    readFile(ARTIFACT, "utf8").then(JSON.parse),
    readFile(VERIFIER_KEY, "utf8").then((x) => x.trim()),
  ]);
  const provider = new JsonRpcProvider(RPC);
  assert((await provider.getNetwork()).chainId === CHAIN &&
    deployment.chainId === Number(CHAIN), "Wrong Besu chain ID");
  assert(await provider.getCode(deployment.contractAddress) !== "0x", "Missing contract");
  const verifier = new Wallet(key.startsWith("0x") ? key : "0x" + key, provider);
  assert(verifier.address.toLowerCase() === deployment.verifierAddress.toLowerCase(),
    "Configured signer is not the saved verifier");

  // Prevent accidental repeated fixture creation. Stop rather than overwriting
  // credentials or changing the identity behind an already used test account.
  const fixtureFile = resolve(FIXTURE_DIR, "fixture.json");
  try {
    const existing = JSON.parse(await readFile(fixtureFile, "utf8"));
    assert(existing.chainId === Number(CHAIN) &&
      existing.contractAddress.toLowerCase() === deployment.contractAddress.toLowerCase(),
      "Existing fixture belongs to another chain/contract");
    await readFile(resolve(FIXTURE_DIR, "credentials.json"));
    await readFile(resolve(FIXTURE_DIR, "secrets.json"));
    console.log(`PASS: retained existing SMS demo fixture ${existing.senderId}`);
    return;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const senderId = ("G8" + randomBytes(4).toString("hex")).toUpperCase();
  const organisationId = keccak256(toUtf8Bytes(`Group8 Demo Organisation ${senderId}`));
  const aggregatorA = keccak256(toUtf8Bytes("Group8 Demo Aggregator A"));
  const aggregatorB = keccak256(toUtf8Bytes("Group8 Demo Aggregator B"));
  const clientGood = randomUUID();
  const clientOther = randomUUID();
  const validUntil = Math.floor(Date.now() / 1000) + 7 * 86400;
  const contract = new Contract(deployment.contractAddress, artifact.abi, verifier);
  const zeroGas = { type: 0, gasPrice: 0n, gasLimit: 500_000n };

  const reg = await contract.registerSender(senderId, organisationId, validUntil, zeroGas);
  const regReceipt = await reg.wait(1, 120000);
  assert(regReceipt?.status === 1, "Failed to register academic SMS fixture");
  const grant = await contract.setAggregatorAuthorization(senderId, aggregatorA, true, zeroGas);
  const grantReceipt = await grant.wait(1, 120000);
  assert(grantReceipt?.status === 1, "Failed to grant academic aggregator route");
  const senderIdKey = await contract.senderIdKey(senderId);
  const fixture = {
    chainId: Number(CHAIN),
    contractAddress: deployment.contractAddress,
    senderId,
    senderIdKey,
    organisationId,
    aggregatorA,
    aggregatorB,
    clientGood,
    clientOther,
    registrationTransaction: reg.hash,
    routeTransaction: grant.hash,
  };

  await runPsql(`
    BEGIN;
    INSERT INTO aggregator_directory (aggregator_id, display_name)
      VALUES (${trustedSql(aggregatorA)}, 'Academic demo aggregator A'),
             (${trustedSql(aggregatorB)}, 'Academic demo aggregator B')
      ON CONFLICT (aggregator_id) DO NOTHING;
    INSERT INTO client_accounts (client_account_id, aggregator_id, organisation_id, active)
      VALUES (${trustedSql(clientGood)}, ${trustedSql(aggregatorA)},
              ${trustedSql(organisationId)}, true),
             (${trustedSql(clientOther)}, ${trustedSql(aggregatorA)},
              ${trustedSql(organisationId)}, true)
      ON CONFLICT (client_account_id) DO NOTHING;
    INSERT INTO client_sender_grants
      (client_account_id, aggregator_id, organisation_id, sender_id_key, active)
      VALUES (${trustedSql(clientGood)}, ${trustedSql(aggregatorA)},
              ${trustedSql(organisationId)}, ${trustedSql(senderIdKey)}, true)
      ON CONFLICT (client_account_id, sender_id_key)
      DO UPDATE SET active = EXCLUDED.active;
    COMMIT;
  `);

  const secrets = {
    aggregatorA: token(),
    aggregatorB: token(),
    clientGood: token(),
    clientOther: token(),
  };
  const credentials = {
    aggregators: [
      { id: aggregatorA.toLowerCase(), sha256: sha256(secrets.aggregatorA) },
      { id: aggregatorB.toLowerCase(), sha256: sha256(secrets.aggregatorB) },
    ],
    clients: [
      { id: clientGood.toLowerCase(), sha256: sha256(secrets.clientGood) },
      { id: clientOther.toLowerCase(), sha256: sha256(secrets.clientOther) },
    ],
  };
  await mkdir(dirname(fixtureFile), { recursive: true, mode: 0o700 });
  await writeFile(resolve(FIXTURE_DIR, "credentials.json"),
    JSON.stringify(credentials, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  await writeFile(resolve(FIXTURE_DIR, "secrets.json"),
    JSON.stringify(secrets, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  await writeFile(fixtureFile,
    JSON.stringify(fixture, null, 2) + "\n", { flag: "wx", mode: 0o600 });

  console.log(`PASS: created ACTIVE synthetic Sender ID ${senderId} and off-chain account grants`);
  console.log(`  registration=${reg.hash} route=${grant.hash}`);
  console.log("  Credentials are local, untracked and not printed. Only the test smoke container reads secrets.json.");
}

main().catch((error) => {
  console.error("FAIL: academic SMS demo fixture:", error?.message ?? error);
  process.exitCode = 1;
});
