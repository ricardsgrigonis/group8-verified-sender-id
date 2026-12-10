import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { Interface, Transaction, Wallet, id, keccak256, toUtf8Bytes } from "ethers";
import { SENDER_REGISTRY_ABI } from "../../../packages/registry-abi/src/sender-registry.mjs";
import { AggregatorService } from "../dist/aggregator.service.js";
import { ApplicationChain } from "../dist/application-chain.js";
import { ApplicationService } from "../dist/application.service.js";

const abi = new Interface(SENDER_REGISTRY_ABI);
const registry = "0x" + "1".repeat(40);
const signer = Wallet.createRandom();
const reviewer = { role: "reviewer", id: "reviewer-a" };
const applicationId = "550e8400-e29b-41d4-a716-446655440000";
const name = "test01";
const aggregatorA = id("Group8 Demo Aggregator A");
const aggregatorB = id("Group8 Demo Aggregator B");
const record = { id: applicationId, canonicalSenderId: name, status: "ACTIVE" };
const body = { authorised: true, reason: "Contract with the SMS company checked" };

const signAuthorisationTx = (authorised, nonce = 7) => signer.signTransaction({
  chainId: 13378, to: registry, nonce, type: 0, gasPrice: 0, gasLimit: 300000,
  data: abi.encodeFunctionData("setAggregatorAuthorization", [name, aggregatorA, authorised]),
});

/**
 * A pooled client that answers each statement from a table of
 * [text it contains, rows or (params) => rows]; the first match wins.
 */
function fakeDb(overrides = []) {
  const statements = [];
  const handlers = [
    ...overrides,
    ["pg_try_advisory_xact_lock", [{ locked: true }]],
    ["WHERE change_id = $1 FOR UPDATE", [{
      outcome: null, transaction_hash: "0x" + "a".repeat(64), reason: body.reason, requested_by: reviewer.id,
    }]],
    ["FROM sender_applications WHERE application_id = $1 FOR UPDATE", [{ application_id: applicationId }]],
    ["AS record", [{ record }]],
    ["FROM aggregator_directory", [
      { id: aggregatorA, display_name: "Academic demo aggregator A" },
      { id: aggregatorB, display_name: "Academic demo aggregator B" },
    ]],
  ];
  const client = {
    async query(sql, params = []) {
      const text = sql.replace(/\s+/g, " ").trim();
      statements.push({ text, params });
      const match = handlers.find(([pattern]) => text.includes(pattern));
      const rows = match ? (typeof match[1] === "function" ? match[1](params) : match[1]) : [];
      if (rows instanceof Error) throw rows;
      return { rows, rowCount: rows.length };
    },
    release() {},
  };
  return {
    db: { connect: async () => client },
    statements,
    audits: () => statements.filter((s) => s.text.startsWith("INSERT INTO sender_application_audit")).map((s) => s.params[2]),
  };
}

function fakeChain({ active = true, authorisedNow = false, outcome = { outcome: "confirmed", hash: "0x" + "b".repeat(64) } } = {}) {
  const calls = [];
  return {
    calls,
    senderActive: async (...args) => { calls.push(["senderActive", ...args]); return active; },
    aggregatorAuthorised: async (...args) => { calls.push(["aggregatorAuthorised", ...args]); return authorisedNow; },
    signAuthorisation: async (...args) => { calls.push(["signAuthorisation", ...args]); return signAuthorisationTx(args[2]); },
    confirmAuthorisation: async (...args) => { calls.push(["confirmAuthorisation", ...args]); return outcome; },
  };
}

// --- AggregatorService ------------------------------------------------------------

test("rejects a malformed aggregator ID, a non-boolean choice or an empty reason before the database", async () => {
  const { db, statements } = fakeDb();
  const service = new AggregatorService(db, fakeChain());
  await assert.rejects(service.change(applicationId, "0x1234", body, reviewer), { status: 400 });
  await assert.rejects(service.change(applicationId, aggregatorA, { ...body, authorised: "yes" }, reviewer), { status: 400 });
  await assert.rejects(service.change(applicationId, aggregatorA, { ...body, reason: "" }, reviewer), { status: 400 });
  assert.equal(statements.length, 0);
});

test("another chain change in progress is refused without signing", async () => {
  const { db } = fakeDb([["pg_try_advisory_xact_lock", [{ locked: false }]]]);
  const chain = fakeChain();
  await assert.rejects(new AggregatorService(db, chain).change(applicationId, aggregatorA, body, reviewer), { status: 409 });
  assert.equal(chain.calls.length, 0);
});

test("a name that is not active is refused", async () => {
  const { db } = fakeDb([["AS record", [{ record: { ...record, status: "APPROVED_PENDING_CHAIN" } }]]]);
  await assert.rejects(new AggregatorService(db, fakeChain()).change(applicationId, aggregatorA, body, reviewer), { status: 409 });
});

test("an aggregator missing from the directory is refused", async () => {
  const { db } = fakeDb();
  const unknown = "0x" + "c".repeat(64);
  await assert.rejects(new AggregatorService(db, fakeChain()).change(applicationId, unknown, body, reviewer), { status: 400 });
});

test("an expired or revoked name is refused the same way for allowing and withdrawing", async () => {
  // The registry reports every aggregator of such a name as not allowed, so a
  // withdrawal must not pass as "already in that state".
  for (const authorised of [true, false]) {
    const { db, audits } = fakeDb();
    const chain = fakeChain({ active: false, authorisedNow: false });
    await assert.rejects(
      new AggregatorService(db, chain).change(applicationId, aggregatorA, { ...body, authorised }, reviewer),
      { status: 409, message: "Sender ID is not active on the registry" },
    );
    assert.deepEqual(chain.calls, [["senderActive", name]]);
    assert.deepEqual(audits(), []);
  }
});

test("nothing is signed when the registry already has the requested state", async () => {
  const { db, audits } = fakeDb();
  const chain = fakeChain({ authorisedNow: true });
  const result = await new AggregatorService(db, chain).change(applicationId, aggregatorA, body, reviewer);
  assert.deepEqual(result, { aggregatorId: aggregatorA, authorised: true, transactionHash: null, changed: false });
  assert.ok(!chain.calls.some(([call]) => call === "signAuthorisation"));
  assert.deepEqual(audits(), []);
});

const otherApplicationId = "6ba7b810-9dad-41d1-80b4-00c04fd430c8";
const unconfirmed = (overrides = {}) => ({
  change_id: "c1", application_id: applicationId, sender_id: name, aggregator_id: aggregatorA,
  aggregator_name: "Academic demo aggregator A", authorised: true, signed_transaction: "0x", ...overrides,
});

test("an unconfirmed change of another kind blocks a new one and says which change is waiting", async () => {
  const other = unconfirmed({
    change_id: "x", application_id: otherApplicationId, sender_id: "other01",
    aggregator_id: aggregatorB, aggregator_name: "Academic demo aggregator B", authorised: false,
  });
  const { db } = fakeDb([["SELECT c.change_id", [other]]]);
  await assert.rejects(new AggregatorService(db, fakeChain()).change(applicationId, aggregatorA, body, reviewer), (error) => {
    assert.equal(error.getStatus(), 409);
    const response = error.getResponse();
    assert.deepEqual(response.pending, {
      kind: "AGGREGATOR_CHANGE", applicationId: otherApplicationId, senderId: "other01",
      aggregatorId: aggregatorB, authorised: false,
    });
    assert.match(response.message, /^A prior aggregator change needs confirmation: withdraw "Academic demo aggregator B" for other01 /);
    assert.ok(response.message.includes(otherApplicationId));
    return true;
  });
});

test("an unconfirmed registration blocks an authorisation and says which name is waiting", async () => {
  const { db } = fakeDb([["signed_registration IS NOT NULL", [{ application_id: otherApplicationId, sender_id: "other01" }]]]);
  const chain = fakeChain();
  await assert.rejects(new AggregatorService(db, chain).change(applicationId, aggregatorA, body, reviewer), (error) => {
    assert.equal(error.getStatus(), 409);
    assert.deepEqual(error.getResponse().pending, { kind: "REGISTRATION", applicationId: otherApplicationId, senderId: "other01" });
    return true;
  });
  assert.ok(!chain.calls.some(([call]) => call === "signAuthorisation"));
});

test("a confirmed change is stored, cleared and audited twice", async () => {
  const { db, statements, audits } = fakeDb();
  const chain = fakeChain();
  const result = await new AggregatorService(db, chain).change(applicationId, aggregatorA.toUpperCase().replace("0X", "0x"), body, reviewer);
  assert.deepEqual(result, { aggregatorId: aggregatorA, authorised: true, transactionHash: "0x" + "b".repeat(64), changed: true });
  const insert = statements.find((s) => s.text.startsWith("INSERT INTO sender_aggregator_changes"));
  assert.equal(insert.params[2], aggregatorA);
  assert.equal(insert.params[7], Transaction.from(insert.params[6]).hash);
  const update = statements.find((s) => s.text.startsWith("UPDATE sender_aggregator_changes"));
  assert.equal(update.params[1], "CONFIRMED");
  assert.deepEqual(audits(), ["AGGREGATOR_CHANGE_PREPARED", "AGGREGATOR_AUTHORISED"]);
});

test("a retry of the same unconfirmed change reuses its signed transaction", async () => {
  const raw = await signAuthorisationTx(true);
  const { db, audits } = fakeDb([["SELECT c.change_id", [unconfirmed({ signed_transaction: raw })]]]);
  const chain = fakeChain();
  await new AggregatorService(db, chain).change(applicationId, aggregatorA, body, reviewer);
  assert.ok(!chain.calls.some(([call]) => call === "signAuthorisation"));
  assert.equal(chain.calls.find(([call]) => call === "confirmAuthorisation")[1], raw);
  assert.deepEqual(audits(), ["AGGREGATOR_AUTHORISED"]);
});

test("a change one reviewer requested and another completed names both in the audit entry", async () => {
  const raw = await signAuthorisationTx(true);
  const secondReviewer = { role: "reviewer", id: "reviewer-b" };
  const { db, statements } = fakeDb([["SELECT c.change_id", [unconfirmed({ signed_transaction: raw })]]]);
  await new AggregatorService(db, fakeChain()).change(
    applicationId, aggregatorA, { ...body, reason: "Retrying for reviewer A" }, secondReviewer,
  );
  const entry = statements.filter((s) => s.text.startsWith("INSERT INTO sender_application_audit")).at(-1).params;
  assert.equal(entry[1], secondReviewer.id);
  assert.equal(entry[2], "AGGREGATOR_AUTHORISED");
  // The reason is the requester's; the retry's own reason does not replace it.
  assert.equal(entry[4].reason, body.reason);
  assert.equal(entry[4].requestedBy, reviewer.id);
  assert.equal(entry[4].confirmedBy, secondReviewer.id);
});

test("an application ID in upper case is the same application: its retry completes and it is stored in lower case", async () => {
  const raw = await signAuthorisationTx(true);
  const retried = fakeDb([["SELECT c.change_id", [unconfirmed({ signed_transaction: raw })]]]);
  const chain = fakeChain();
  const result = await new AggregatorService(retried.db, chain).change(applicationId.toUpperCase(), aggregatorA, body, reviewer);
  assert.equal(result.changed, true);
  assert.equal(chain.calls.find(([call]) => call === "confirmAuthorisation")[1], raw);

  const fresh = fakeDb();
  await new AggregatorService(fresh.db, fakeChain()).change(applicationId.toUpperCase(), aggregatorA, body, reviewer);
  const insert = fresh.statements.find((s) => s.text.startsWith("INSERT INTO sender_aggregator_changes"));
  assert.equal(insert.params[1], applicationId);
  for (const statement of fresh.statements.filter((s) => s.text.includes("application_id = $1"))) {
    assert.equal(statement.params[0], applicationId, statement.text);
  }
});

test("a reverted or replaced transaction is recorded and reported as a conflict", async () => {
  for (const [outcome, action] of [
    [{ outcome: "reverted", hash: "0x" + "d".repeat(64) }, "AGGREGATOR_CHANGE_REVERTED"],
    [{ outcome: "replaced", hash: "0x" + "d".repeat(64), replacementHash: "0x" + "e".repeat(64) }, "AGGREGATOR_CHANGE_REPLACED"],
  ]) {
    const { db, statements, audits } = fakeDb();
    await assert.rejects(
      new AggregatorService(db, fakeChain({ outcome })).change(applicationId, aggregatorA, body, reviewer),
      { status: 409 },
    );
    assert.deepEqual(audits(), ["AGGREGATOR_CHANGE_PREPARED", action]);
    const details = statements.filter((s) => s.text.startsWith("INSERT INTO sender_application_audit")).at(-1).params[4];
    assert.equal(details.replacementHash, outcome.replacementHash);
  }
});

test("an outcome another request already recorded is not recorded twice", async () => {
  const { db, audits } = fakeDb([["WHERE change_id = $1 FOR UPDATE", [{ outcome: "CONFIRMED", transaction_hash: "0x", reason: "r" }]]]);
  const result = await new AggregatorService(db, fakeChain()).change(applicationId, aggregatorA, body, reviewer);
  assert.equal(result.changed, true);
  assert.deepEqual(audits(), ["AGGREGATOR_CHANGE_PREPARED"]);
});

test("states report the registry's answer and any unconfirmed change per aggregator", async () => {
  const { db } = fakeDb([[
    "AND outcome IS NULL", [{ aggregator_id: aggregatorB, authorised: true, transaction_hash: "0x" + "f".repeat(64) }],
  ]]);
  const chain = fakeChain();
  chain.aggregatorAuthorised = async (_, aggregator) => aggregator === aggregatorA;
  const { aggregators } = await new AggregatorService(db, chain).states(applicationId);
  assert.deepEqual(aggregators, [
    { id: aggregatorA, displayName: "Academic demo aggregator A", authorised: true, pending: null },
    { id: aggregatorB, displayName: "Academic demo aggregator B", authorised: false,
      pending: { authorised: true, transactionHash: "0x" + "f".repeat(64) } },
  ]);
});

test("reading the states takes no row lock, and an unknown application is not found", async () => {
  const { db, statements } = fakeDb();
  await new AggregatorService(db, fakeChain()).states(applicationId);
  assert.deepEqual(statements.filter((s) => s.text.includes("FOR UPDATE")), []);

  const missing = fakeDb([["AS record", []]]);
  await assert.rejects(new AggregatorService(missing.db, fakeChain()).states(applicationId), { status: 404 });
  await assert.rejects(new AggregatorService(missing.db, fakeChain()).change(applicationId, aggregatorA, body, reviewer), { status: 404 });
});

// --- registration shares the one-unconfirmed-transaction rule ---------------------

test("an unconfirmed aggregator change blocks a new registration", async () => {
  const approved = { ...record, status: "APPROVED_PENDING_CHAIN" };
  const { db } = fakeDb([
    ["applicant_principal_id = $2", [{ application_id: applicationId }]],
    ["AS record", [{ record: approved, applicant_id: "applicant-a", signed_registration: null }]],
    ["FROM sender_aggregator_changes c", [unconfirmed()]],
  ]);
  let signed = false;
  const chain = { sign: async () => { signed = true; return "0x"; } };
  await assert.rejects(new ApplicationService(db, chain).register(applicationId, reviewer), { status: 409 });
  assert.equal(signed, false);
});

// --- ApplicationChain ---------------------------------------------------------------

function chainWith(provider, contract = {}) {
  const chain = Object.create(ApplicationChain.prototype);
  Object.assign(chain, { provider, signer, address: registry, contract });
  return chain;
}

const network = { getNetwork: async () => ({ chainId: 13378n }) };

test("signAuthorisation refuses a name the registry does not consider active", async () => {
  const chain = chainWith(network, { isActive: async () => false });
  await assert.rejects(chain.signAuthorisation(name, aggregatorA, true), { status: 409 });
});

test("signAuthorisation signs exactly the requested change with the pending nonce", async () => {
  const chain = chainWith(
    { ...network, getTransactionCount: async () => 5 },
    { isActive: async () => true, hasRole: async () => true },
  );
  const transaction = Transaction.from(await chain.signAuthorisation(name, aggregatorA, false));
  assert.equal(transaction.nonce, 5);
  assert.equal(transaction.to, registry);
  assert.deepEqual([...abi.decodeFunctionData("setAggregatorAuthorization", transaction.data)], [name, aggregatorA, false]);
});

test("signAuthorisation needs the verifier role", async () => {
  const chain = chainWith(network, { isActive: async () => true, hasRole: async () => false });
  await assert.rejects(chain.signAuthorisation(name, aggregatorA, true), { status: 503 });
});

function minedWith(raw, event) {
  const transaction = Transaction.from(raw);
  const log = { address: registry, ...abi.encodeEventLog("AggregatorAuthorizationUpdated", event) };
  return {
    ...network,
    getTransactionReceipt: async () => ({ hash: transaction.hash, to: registry, from: signer.address, status: 1, logs: [log] }),
  };
}
const eventFor = (overrides = {}) => {
  const values = { key: keccak256(toUtf8Bytes(name)), aggregator: aggregatorA, authorised: true, verifier: signer.address, ...overrides };
  return [values.key, values.aggregator, values.authorised, values.verifier];
};

test("confirmAuthorisation accepts the matching registry event", async () => {
  const raw = await signAuthorisationTx(true);
  const result = await chainWith(minedWith(raw, eventFor())).confirmAuthorisation(raw, name, aggregatorA, true);
  assert.deepEqual(result, { hash: Transaction.from(raw).hash, outcome: "confirmed" });
});

test("confirmAuthorisation rejects an event for another aggregator, state or signer", async () => {
  const raw = await signAuthorisationTx(true);
  for (const overrides of [
    { aggregator: aggregatorB },
    { authorised: false },
    { verifier: Wallet.createRandom().address },
  ]) {
    await assert.rejects(
      chainWith(minedWith(raw, eventFor(overrides))).confirmAuthorisation(raw, name, aggregatorA, true),
      { status: 503 },
      JSON.stringify(overrides),
    );
  }
});

test("confirmAuthorisation rejects a stored transaction for another change", async () => {
  const raw = await signAuthorisationTx(false);
  await assert.rejects(chainWith(minedWith(raw, eventFor())).confirmAuthorisation(raw, name, aggregatorA, true), { status: 503 });
});
