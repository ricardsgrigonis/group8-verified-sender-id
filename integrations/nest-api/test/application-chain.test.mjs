import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Interface, Wallet, id } from "ethers";
import { ApplicationChain } from "../dist/application-chain.js";

const registry = "0x" + "1".repeat(40);
const signer = Wallet.createRandom();
const application = { canonicalSenderId: "demo", organisationId: id("fixture:demo-a") };
const abi = new Interface(["function registerSender(string,bytes32,uint64)"]);
const raw = await signer.signTransaction({
  chainId: 13378, to: registry, nonce: 7, type: 0, gasPrice: 0, gasLimit: 300000,
  data: abi.encodeFunctionData("registerSender", [application.canonicalSenderId, application.organisationId, 1900000000]),
});

function chainWith(provider) {
  // Exercise only the trusted RPC boundary using a temporary, in-memory signer.
  const chain = Object.create(ApplicationChain.prototype);
  Object.assign(chain, { provider, signer, address: registry });
  return chain;
}

function unavailableBroadcast(overrides = {}) {
  return {
    getNetwork: async () => ({ chainId: 13378n }),
    getTransactionReceipt: async () => null,
    broadcastTransaction: async () => { throw new Error("RPC transport error"); },
    getTransaction: async () => null,
    getBlockNumber: async () => 20,
    ...overrides,
  };
}

test("a mined competing transaction releases the prepared nonce only on proof of the other hash", async () => {
  const hash = id("different signed transaction");
  const provider = unavailableBroadcast({
    getTransactionCount: async (_, height) => height >= 17 ? 8 : 7,
    getBlock: async (height, prefetch) => {
      assert.equal(height, 17);
      assert.equal(prefetch, true);
      return { prefetchedTransactions: [{ hash, nonce: 7, from: signer.address }] };
    },
  });
  const outcome = await chainWith(provider).confirm(raw, application);
  assert.equal(outcome.outcome, "replaced");
  assert.equal(outcome.replacementHash, hash);
});

test("an uncertain send preserves the prepared hash for retry", async () => {
  const provider = unavailableBroadcast({ getTransactionCount: async () => 7 });
  await assert.rejects(chainWith(provider).confirm(raw, application), { status: 503 });
});

test("an unavailable receipt with a consumed nonce requires a matching competing transaction", async () => {
  const provider = unavailableBroadcast({
    getTransactionCount: async (_, height) => height >= 17 ? 8 : 7,
    getBlock: async () => ({ prefetchedTransactions: [] }),
  });
  await assert.rejects(chainWith(provider).confirm(raw, application), { status: 503 });
});

test("confirmation timeouts return a retryable service error", async () => {
  const provider = unavailableBroadcast({
    getTransaction: async () => ({}),
    waitForTransaction: async () => { throw new Error("wait timed out"); },
  });
  await assert.rejects(chainWith(provider).confirm(raw, application), { status: 503 });
});

test("a malformed key produces a startup error safe to log", t => {
  const dir = mkdtempSync(join(tmpdir(), "m2-config-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const deployment = join(dir, "deployment.json");
  const key = join(dir, "invalid.key");
  writeFileSync(deployment, JSON.stringify({ chainId: 13378, contractAddress: registry, verifierAddress: signer.address }));
  writeFileSync(key, "invalid-synthetic-sentinel");
  const config = {
    M2_CREDENTIALS_FILE: join(dir, "credentials.json"),
    M2_DEPLOYMENT_FILE: deployment,
    M2_VERIFIER_KEY_FILE: key,
    M2_RPC_URL: "http://127.0.0.1:8545",
  };
  for (const [name, value] of Object.entries(config)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  assert.throws(() => new ApplicationChain(), { message: "Invalid M2 verifier signing key" });
});
