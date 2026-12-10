import { expect } from "chai";
import hre from "hardhat";
import { Interface } from "ethers";
import { SENDER_REGISTRY_ABI } from "../../registry-abi/src/sender-registry.mjs";

// The sync worker, the SMS fixture tools and the NestJS API use the shared
// declaration instead of this package's compiled artifact. Full signatures are
// compared, including parameter names, because callers read decoded values by
// name.
const signatures = (abi: ConstructorParameters<typeof Interface>[0]) =>
  new Interface(abi).fragments.map((fragment) => fragment.format("full")).sort();

describe("shared SenderRegistry ABI", function () {
  it("lists exactly the compiled contract interface", async function () {
    const artifact = await hre.artifacts.readArtifact("SenderRegistry");
    expect(signatures(SENDER_REGISTRY_ABI)).to.deep.equal(signatures(artifact.abi));
  });
});
