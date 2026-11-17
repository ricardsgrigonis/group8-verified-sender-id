import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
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
