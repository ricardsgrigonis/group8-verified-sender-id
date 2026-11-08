import { expect } from "chai";
import hre from "hardhat";
import { encodeBytes32String, keccak256, toUtf8Bytes, ZeroHash } from "ethers";

const { ethers, networkHelpers } = await hre.network.create();

const ORG_A = encodeBytes32String("ORG_A");
const ORG_B = encodeBytes32String("ORG_B");
const AGG_A = encodeBytes32String("AGGREGATOR_A");
const AGG_B = encodeBytes32String("AGGREGATOR_B");
const keyOf = (name: string) => keccak256(toUtf8Bytes(name.toLowerCase()));

async function deployRegistry() {
  const [admin, verifier, outsider] = await ethers.getSigners();
  const registry = await ethers.deployContract("SenderRegistry", [
    admin.address,
    verifier.address,
  ]);
  await registry.waitForDeployment();

  const validUntil = BigInt(await networkHelpers.time.latest()) + 3600n;
  return { registry, admin, verifier, outsider, validUntil };
}

describe("SenderRegistry", function () {
  it("assigns separate administrator and verifier roles", async function () {
    const { registry, admin, verifier, outsider } =
      await networkHelpers.loadFixture(deployRegistry);
    expect(await registry.hasRole(await registry.DEFAULT_ADMIN_ROLE(), admin.address)).to.equal(true);
    expect(await registry.hasRole(await registry.VERIFIER_ROLE(), verifier.address)).to.equal(true);
    expect(await registry.hasRole(await registry.VERIFIER_ROLE(), outsider.address)).to.equal(false);
  });

  it("registers a name using a canonical sender key and emits an event", async function () {
    const { registry, verifier, validUntil } =
      await networkHelpers.loadFixture(deployRegistry);
    await expect(registry.connect(verifier).getFunction("registerSender")("CSDD", ORG_A, validUntil))
      .to.emit(registry, "SenderRegistered")
      .withArgs(keyOf("csdd"), ORG_A, "csdd", validUntil, verifier.address);

    const stored = await registry.getRegistration("CsDd");
    expect(stored.canonicalSenderId).to.equal("csdd");
    expect(stored.organisationId).to.equal(ORG_A);
    expect(stored.validUntil).to.equal(validUntil);
    expect(stored.status).to.equal(1n);
    expect(await registry.isActive("csdd")).to.equal(true);
  });

  it("rejects conflicting case-insensitive duplicates, including another owner", async function () {
    const { registry, verifier, validUntil } =
      await networkHelpers.loadFixture(deployRegistry);
    await registry.connect(verifier).getFunction("registerSender")("CSDD", ORG_A, validUntil);
    await expect(registry.connect(verifier).getFunction("registerSender")("csdd", ORG_B, validUntil))
      .to.be.revertedWithCustomError(registry, "SenderIdAlreadyRegistered")
      .withArgs(keyOf("csdd"));
  });

  it("blocks unprivileged registration, route authorisation and revocation", async function () {
    const { registry, verifier, outsider, validUntil } =
      await networkHelpers.loadFixture(deployRegistry);
    const role = await registry.VERIFIER_ROLE();

    await expect(registry.connect(outsider).getFunction("registerSender")("CSDD", ORG_A, validUntil))
      .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
      .withArgs(outsider.address, role);
    await registry.connect(verifier).getFunction("registerSender")("CSDD", ORG_A, validUntil);
    await expect(registry.connect(outsider).getFunction("setAggregatorAuthorization")("CSDD", AGG_A, true))
      .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
    await expect(registry.connect(outsider).getFunction("revokeSender")("CSDD"))
      .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
  });

  it("enforces sender format and nonempty organisation IDs", async function () {
    const { registry, verifier, validUntil } =
      await networkHelpers.loadFixture(deployRegistry);
    for (const invalid of ["AB", "LatvijasPasts", "-CSDD", "CSDD-", "CS_DD", "12 34", "CŠDD"]) {
      await expect(registry.senderIdKey(invalid))
        .to.be.revertedWithCustomError(registry, "InvalidSenderId");
    }
    await expect(registry.connect(verifier).getFunction("registerSender")("CSDD", ZeroHash, validUntil))
      .to.be.revertedWithCustomError(registry, "InvalidOrganisationId");
  });

  it("rejects expired or immediate-expiry registration validity", async function () {
    const { registry, verifier } = await networkHelpers.loadFixture(deployRegistry);
    await expect(registry.connect(verifier).getFunction("registerSender")("CSDD", ORG_A, 1n))
      .to.be.revertedWithCustomError(registry, "InvalidValidity");
  });

  it("allows only explicitly authorised aggregators for an active sender", async function () {
    const { registry, verifier, validUntil } =
      await networkHelpers.loadFixture(deployRegistry);
    await registry.connect(verifier).getFunction("registerSender")("CSDD", ORG_A, validUntil);
    expect(await registry.isAggregatorAuthorized("CSDD", AGG_A)).to.equal(false);
    expect(await registry.isAggregatorAuthorized("CSDD", AGG_B)).to.equal(false);

    await expect(registry.connect(verifier).getFunction("setAggregatorAuthorization")("CSDD", AGG_A, true))
      .to.emit(registry, "AggregatorAuthorizationUpdated")
      .withArgs(keyOf("csdd"), AGG_A, true, verifier.address);
    expect(await registry.isAggregatorAuthorized("cSdD", AGG_A)).to.equal(true);
    expect(await registry.isAggregatorAuthorized("csdd", AGG_B)).to.equal(false);
  });

  it("allows revocation of an aggregator permission", async function () {
    const { registry, verifier, validUntil } =
      await networkHelpers.loadFixture(deployRegistry);
    await registry.connect(verifier).getFunction("registerSender")("CSDD", ORG_A, validUntil);
    await registry.connect(verifier).getFunction("setAggregatorAuthorization")("CSDD", AGG_A, true);
    await registry.connect(verifier).getFunction("setAggregatorAuthorization")("CSDD", AGG_A, false);
    expect(await registry.isAggregatorAuthorized("CSDD", AGG_A)).to.equal(false);
  });

  it("rejects an aggregator ID of all zero bytes", async function () {
    const { registry, verifier, validUntil } =
      await networkHelpers.loadFixture(deployRegistry);
    await registry.connect(verifier).getFunction("registerSender")("CSDD", ORG_A, validUntil);
    await expect(registry.connect(verifier).getFunction("setAggregatorAuthorization")("CSDD", ZeroHash, true))
      .to.be.revertedWithCustomError(registry, "InvalidAggregatorId");
  });

  it("handles expiry on read even when stored status remains ACTIVE", async function () {
    const { registry, verifier, validUntil } =
      await networkHelpers.loadFixture(deployRegistry);
    await registry.connect(verifier).getFunction("registerSender")("CSDD", ORG_A, validUntil);
    await registry.connect(verifier).getFunction("setAggregatorAuthorization")("CSDD", AGG_A, true);
    await networkHelpers.time.increaseTo(validUntil + 1n);

    expect(await registry.isActive("CSDD")).to.equal(false);
    expect(await registry.isAggregatorAuthorized("CSDD", AGG_A)).to.equal(false);
    expect((await registry.getRegistration("CSDD")).status).to.equal(1n);
    await expect(registry.connect(verifier).getFunction("setAggregatorAuthorization")("CSDD", AGG_B, true))
      .to.be.revertedWithCustomError(registry, "SenderIdNotActive");
  });

  it("revokes a sender permanently and emits the revocation event", async function () {
    const { registry, verifier, validUntil } =
      await networkHelpers.loadFixture(deployRegistry);
    await registry.connect(verifier).getFunction("registerSender")("CSDD", ORG_A, validUntil);
    await registry.connect(verifier).getFunction("setAggregatorAuthorization")("CSDD", AGG_A, true);

    await expect(registry.connect(verifier).getFunction("revokeSender")("CsDd"))
      .to.emit(registry, "SenderRevoked")
      .withArgs(keyOf("csdd"), verifier.address);
    expect(await registry.isActive("CSDD")).to.equal(false);
    expect(await registry.isAggregatorAuthorized("CSDD", AGG_A)).to.equal(false);
    expect((await registry.getRegistration("CSDD")).status).to.equal(2n);
    await expect(registry.connect(verifier).getFunction("registerSender")("csdd", ORG_B, validUntil))
      .to.be.revertedWithCustomError(registry, "SenderIdAlreadyRegistered");
  });

  it("rejects changing unknown or revoked registrations", async function () {
    const { registry, verifier, validUntil } =
      await networkHelpers.loadFixture(deployRegistry);
    await expect(registry.getRegistration("CSDD"))
      .to.be.revertedWithCustomError(registry, "SenderIdNotRegistered");
    await expect(registry.connect(verifier).getFunction("setAggregatorAuthorization")("CSDD", AGG_A, true))
      .to.be.revertedWithCustomError(registry, "SenderIdNotActive");

    await registry.connect(verifier).getFunction("registerSender")("CSDD", ORG_A, validUntil);
    await registry.connect(verifier).getFunction("revokeSender")("CSDD");
    await expect(registry.connect(verifier).getFunction("revokeSender")("CSDD"))
      .to.be.revertedWithCustomError(registry, "SenderIdNotActive");
  });
});
