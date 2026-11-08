import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("SenderRegistryModule", (m) => {
  // Development accounts only; configure explicit identities for Besu deployment.
  const admin = m.getAccount(0);
  const verifier = m.getAccount(1);
  const registry = m.contract("SenderRegistry", [admin, verifier]);

  return { registry };
});
