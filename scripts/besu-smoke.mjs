// Docker-only smoke test: 4 validators, interconnected peers, and a common growing QBFT chain.
const names = ["besu-lmt", "besu-tele2", "besu-bite", "besu-verifier"];
const chainId = 13378;
const deadline = Date.now() + 150_000;
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function rpc(name, method, params = []) {
  const response = await fetch(`http://${name}:8545`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`${name}: ${method}: HTTP ${response.status}`);
  const result = await response.json();
  if (result.error || result.result === undefined) {
    throw new Error(`${name}: ${method}: ${JSON.stringify(result.error ?? result)}`);
  }
  return result.result;
}

async function inspect() {
  const states = await Promise.all(names.map(async (name) => {
    const [id, block, peers, validators] = await Promise.all([
      rpc(name, "eth_chainId"),
      rpc(name, "eth_blockNumber"),
      rpc(name, "net_peerCount"),
      rpc(name, "qbft_getValidatorsByBlockNumber", ["latest"]),
    ]);
    if (Number.parseInt(id, 16) !== chainId) throw new Error(`${name}: wrong chain ID: ${id}`);
    if (!Array.isArray(validators) || validators.length !== 4) {
      throw new Error(`${name}: expected 4 QBFT validators; got ${JSON.stringify(validators)}`);
    }
    if (Number.parseInt(peers, 16) < 1) throw new Error(`${name}: no connected peers yet`);
    return { name, height: Number.parseInt(block, 16), peers: Number.parseInt(peers, 16), validators };
  }));
  const sets = states.map((s) => s.validators.map((v) => v.toLowerCase()).sort().join(","));
  if (new Set(sets).size !== 1 || new Set(states[0].validators.map((v) => v.toLowerCase())).size !== 4) {
    throw new Error("Nodes disagree on the validator set");
  }

  const minimumHeight = Math.min(...states.map((s) => s.height));
  if (minimumHeight < 2) throw new Error(`Waiting for QBFT blocks (lowest height ${minimumHeight})`);
  if (Math.max(...states.map((s) => s.height)) - minimumHeight > 3) {
    throw new Error("QBFT nodes have not caught up to one another yet");
  }
  const atHeight = `0x${minimumHeight.toString(16)}`;
  const blocks = await Promise.all(names.map((name) => rpc(name, "eth_getBlockByNumber", [atHeight, false])));
  const hashes = blocks.map((b) => b?.hash?.toLowerCase());
  if (hashes.some((h) => !h) || new Set(hashes).size !== 1) {
    throw new Error(`Nodes disagree on block hash at height ${minimumHeight}`);
  }

  return states;
}

let lastProblem = "No successful JSON-RPC response";
while (Date.now() < deadline) {
  try {
    const before = await inspect();
    await delay(4000);
    const after = await inspect();
    if (Math.min(...after.map((s) => s.height)) > Math.min(...before.map((s) => s.height))) {
      console.log("PASS: four Besu QBFT validators share a growing chain.");
      for (const node of after) {
        console.log(`  ${node.name}: block ${node.height}, peers ${node.peers}, validators ${node.validators.length}`);
      }
      process.exit(0);
    }
    lastProblem = "Connected network has not produced another block yet";
  } catch (error) {
    lastProblem = error instanceof Error ? error.message : String(error);
  }
  console.log(`Waiting for QBFT: ${lastProblem}`);
  await delay(4000);
}
console.error(`FAIL: QBFT smoke test timed out: ${lastProblem}`);
process.exit(1);
