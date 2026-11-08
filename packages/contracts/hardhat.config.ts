import { defineConfig } from "hardhat/config";
import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers";

export default defineConfig({
  plugins: [hardhatToolboxMochaEthers],
  networks: {
    localhost: {
      type: "http",
      chainType: "l1",
      url: process.env.HARDHAT_RPC_URL ?? "http://127.0.0.1:8545",
      accounts: "remote",
    },
  },
  solidity: {
    version: "0.8.38",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "shanghai",
    },
  },
});
