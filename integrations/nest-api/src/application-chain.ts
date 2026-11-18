import { readFileSync } from "node:fs";
import { ConflictException, HttpException, Injectable, OnModuleDestroy, ServiceUnavailableException } from "@nestjs/common";
import { Contract, getAddress, Interface, JsonRpcProvider, Wallet, Transaction, keccak256, toUtf8Bytes, FetchRequest } from "ethers";
import type { ApplicationRecord } from "./application-workflow.js";

const abi = new Interface([
  "function getRegistration(string) view returns (tuple(string canonicalSenderId, bytes32 organisationId, uint64 validUntil, uint8 status))",
  "function registerSender(string,bytes32,uint64)",
  "function hasRole(bytes32,address) view returns (bool)",
  "error SenderIdNotRegistered(bytes32)",
  "event SenderRegistered(bytes32 indexed senderIdKey,bytes32 indexed organisationId,string canonicalSenderId,uint64 validUntil,address indexed verifier)",
]);
const chainId = 13378n;

type RegistrationReceipt =
  | { outcome: "confirmed" | "reverted"; hash: string }
  | { outcome: "replaced"; hash: string; replacementHash: string };

@Injectable()
export class ApplicationChain implements OnModuleDestroy {
  private readonly provider?: JsonRpcProvider;
  private readonly signer?: Wallet;
  private readonly contract?: Contract;
  private readonly address?: string;

  constructor() {
    if (!process.env.M2_CREDENTIALS_FILE) return;
    const { contractAddress, verifierAddress, chainId: expectedChain } = JSON.parse(
      readFileSync(process.env.M2_DEPLOYMENT_FILE!, "utf8"),
    );
    const request = new FetchRequest(process.env.M2_RPC_URL!);
    request.timeout = 5000;
    this.provider = new JsonRpcProvider(request, undefined, { cacheTimeout: -1 });
    const key = readFileSync(process.env.M2_VERIFIER_KEY_FILE!, "utf8").trim();
    try {
      this.signer = new Wallet(key, this.provider);
    } catch {
      // ethers can include malformed input in its exception. Nest logs startup errors.
      throw new Error("Invalid M2 verifier signing key");
    }
    if (BigInt(expectedChain) !== chainId || this.signer.address !== verifierAddress) {
      throw new Error("M2 deployment and verifier configuration do not match");
    }
    this.address = getAddress(contractAddress);
    this.contract = new Contract(contractAddress, abi, this.provider);
  }

  onModuleDestroy(): void {
    this.provider?.destroy();
  }

  async reserved(name: string): Promise<boolean> {
    const key = keccak256(toUtf8Bytes(name));
    try {
      if (!this.provider || !this.contract || (await this.provider.getNetwork()).chainId !== chainId) {
        throw new Error("Unexpected registry network");
      }
      await this.contract.getRegistration(name);
      return true;
    } catch (error) {
      const revert = error as { revert?: { name?: string; args?: readonly unknown[] } };
      if (revert.revert?.name === "SenderIdNotRegistered" && revert.revert.args?.[0] === key) return false;
      throw new ServiceUnavailableException("Registry lookup failed");
    }
  }

  async sign(application: ApplicationRecord): Promise<string> {
    if (!this.signer || !this.provider || !this.contract) throw new ServiceUnavailableException();
    if (await this.reserved(application.canonicalSenderId)) throw new ConflictException("Sender ID already reserved");
    try {
      return await this.prepareTransaction(application, this.provider, this.signer, this.contract);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException("Registry signer or RPC unavailable");
    }
  }

  private async prepareTransaction(
    application: ApplicationRecord, provider: JsonRpcProvider, signer: Wallet, contract: Contract,
  ): Promise<string> {
    const role = keccak256(toUtf8Bytes("VERIFIER_ROLE"));
    if (!await contract.hasRole(role, signer.address)) {
      throw new ServiceUnavailableException("Registry signer lacks verifier role");
    }
    const block = await provider.getBlock("latest");
    if (!block) throw new ServiceUnavailableException("Registry block unavailable");
    return signer.signTransaction({
      to: this.address,
      data: abi.encodeFunctionData("registerSender", [
        application.canonicalSenderId, application.organisationId, block.timestamp + 365 * 86400,
      ]),
      chainId,
      nonce: await provider.getTransactionCount(signer.address, "pending"),
      gasLimit: 300000,
      gasPrice: 0,
      type: 0,
    });
  }

  async confirm(raw: string, application: ApplicationRecord): Promise<RegistrationReceipt> {
    try {
      return await this.reconcile(raw, application);
    } catch (error) {
      // ethers errors can include a serialized signed transaction or RPC URL.
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException("Registration confirmation unavailable, retry this application");
    }
  }

  private async reconcile(raw: string, application: ApplicationRecord): Promise<RegistrationReceipt> {
    if (!this.provider || !this.signer || !this.address) throw new ServiceUnavailableException();
    const transaction = Transaction.from(raw);
    const hash = transaction.hash;
    const expected = abi.decodeFunctionData("registerSender", transaction.data);
    if (!hash || transaction.chainId !== chainId || transaction.to !== this.address ||
        transaction.from !== this.signer.address || expected[0] !== application.canonicalSenderId ||
        expected[1] !== application.organisationId || (await this.provider.getNetwork()).chainId !== chainId) {
      throw new ServiceUnavailableException("Prepared registration does not match this deployment and approval");
    }
    let receipt = await this.provider.getTransactionReceipt(hash);
    if (!receipt) {
      try {
        await this.provider.broadcastTransaction(raw);
      } catch {
        // A retry may find this exact transaction already pending or mined.
        receipt = await this.provider.getTransactionReceipt(hash);
        if (!receipt && !await this.provider.getTransaction(hash)) {
          const replacementHash = await findConfirmedReplacement(this.provider, this.signer.address, transaction.nonce, hash);
          if (replacementHash) return { hash, outcome: "replaced", replacementHash };
          throw new ServiceUnavailableException("Registration broadcast uncertain, retry this application");
        }
      }
      receipt ??= await this.provider.waitForTransaction(hash, 1, 15000);
    }
    if (!receipt) throw new ServiceUnavailableException("Registration confirmation pending");
    if (receipt.hash !== hash || receipt.to !== transaction.to || receipt.from !== transaction.from) {
      throw new ServiceUnavailableException("Registry receipt did not match the signed transaction");
    }
    if (receipt.status === 0) return { hash, outcome: "reverted" };
    const event = receipt.logs.some((log) => {
      if (log.address.toLowerCase() !== this.address?.toLowerCase()) return false;
      const decoded = abi.parseLog(log);
      return decoded?.name === "SenderRegistered" &&
        decoded.args.senderIdKey === keccak256(toUtf8Bytes(application.canonicalSenderId)) &&
        decoded.args.canonicalSenderId === application.canonicalSenderId &&
        decoded.args.organisationId === application.organisationId &&
        decoded.args.validUntil === expected[2] &&
        decoded.args.verifier.toLowerCase() === this.signer?.address.toLowerCase();
    });
    if (receipt.status !== 1 || !event) throw new ServiceUnavailableException("Registration receipt did not match approval");
    return { hash, outcome: "confirmed" };
  }
}

// A higher pending nonce or an absent receipt alone cannot prove replacement.
// Locate the mined transaction that consumed this nonce on the QBFT chain.
async function findConfirmedReplacement(
  provider: JsonRpcProvider, signer: string, nonce: number, originalHash: string,
): Promise<string | null> {
  let high = await provider.getBlockNumber();
  if (await provider.getTransactionCount(signer, high) <= nonce) return null;
  // Start at the tip to avoid requesting pruned historical state for a recent replacement.
  let distance = 1;
  let low = Math.max(0, high - distance);
  while (low > 0 && await provider.getTransactionCount(signer, low) > nonce) {
    high = low;
    distance *= 2;
    low = Math.max(0, high - distance);
  }
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (await provider.getTransactionCount(signer, middle) > nonce) high = middle;
    else low = middle + 1;
  }
  const block = await provider.getBlock(low, true);
  const consumed = block?.prefetchedTransactions.find((tx) => tx.from === signer && tx.nonce === nonce);
  return consumed && consumed.hash !== originalHash ? consumed.hash : null;
}
