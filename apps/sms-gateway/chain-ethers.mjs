/**
 * Besu fixture tools only: use the ethers dependency owned by the contract
 * workspace rather than pretending the HTTP gateway has its own installation.
 *
 * pnpm isolates workspace dependencies, so a bare "ethers" import from
 * apps/sms-gateway/ would fail with ERR_MODULE_NOT_FOUND. The compiled
 * contract tools image already installs ethers in packages/contracts.
 *
 * This helper is not imported by the SMS HTTP server or per-message policy.
 * When a proper dedicated fixture workspace is added, declare ethers there
 * and remove this explicitly scoped development-only bridge.
 */
import { createRequire } from "node:module";

const fromContracts = createRequire(
  new URL("../../packages/contracts/package.json", import.meta.url),
);
const ethers = fromContracts("ethers");

export const {
  Contract, JsonRpcProvider, Wallet, keccak256, toUtf8Bytes, version,
} = ethers;

if (typeof Contract !== "function" ||
    typeof JsonRpcProvider !== "function" ||
    typeof Wallet !== "function" ||
    typeof keccak256 !== "function" ||
    typeof toUtf8Bytes !== "function") {
  throw new Error("Ethers contract-workspace dependency is incomplete");
}
