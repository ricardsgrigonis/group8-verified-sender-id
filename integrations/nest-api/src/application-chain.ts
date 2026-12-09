import { readFileSync } from "node:fs";
import { ConflictException, HttpException, Injectable, OnModuleDestroy, ServiceUnavailableException } from "@nestjs/common";
import {
  Contract, getAddress, Interface, JsonRpcProvider, Wallet, Transaction, keccak256, toUtf8Bytes, FetchRequest,
  type LogDescription, type Result,
} from "ethers";
import type { ApplicationRecord } from "@trusted-sender/application-review";
import { SENDER_REGISTRY_ABI } from "../../../packages/registry-abi/src/sender-registry.mjs";

const abi = new Interface(SENDER_REGISTRY_ABI);
const chainId = 13378n;

export type ChainReceipt =
  | { outcome: "confirmed" | "reverted"; hash: string }
  | { outcome: "replaced"; hash: string; replacementHash: string };

// What a prepared verifier transaction must call, and the event its receipt
// must contain. `noun` names it in errors ("registration", "authorisation").
type Expected = {
  noun: string;
  call: string;
  matchesCall: (args: Result) => boolean;
  matchesEvent: (event: LogDescription, args: Result) => boolean;
};

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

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
    return this.signVerifierCall(provider, signer, contract, async () => {
      const block = await provider.getBlock("latest");
      if (!block) throw new ServiceUnavailableException("Registry block unavailable");
      return abi.encodeFunctionData("registerSender", [
        application.canonicalSenderId, application.organisationId, block.timestamp + 365 * 86400,
      ]);
    });
  }

  // Every verifier transaction: role check, then the call data, then the next
  // pending nonce. Callers hold the shared PostgreSQL nonce lock, so two of
  // them never get the same nonce.
  private async signVerifierCall(
    provider: JsonRpcProvider, signer: Wallet, contract: Contract, callData: () => Promise<string>,
  ): Promise<string> {
    const role = keccak256(toUtf8Bytes("VERIFIER_ROLE"));
    if (!await contract.hasRole(role, signer.address)) {
      throw new ServiceUnavailableException("Registry signer lacks verifier role");
    }
    return signer.signTransaction({
      to: this.address,
      data: await callData(),
      chainId,
      nonce: await provider.getTransactionCount(signer.address, "pending"),
      gasLimit: 300000,
      gasPrice: 0,
      type: 0,
    });
  }

  async confirm(raw: string, application: ApplicationRecord): Promise<ChainReceipt> {
    return this.confirmVerifierCall(raw, {
      noun: "registration",
      call: "registerSender",
      matchesCall: (args) => args[0] === application.canonicalSenderId && args[1] === application.organisationId,
      matchesEvent: (event, args) => event.name === "SenderRegistered" &&
        event.args.senderIdKey === keccak256(toUtf8Bytes(application.canonicalSenderId)) &&
        event.args.canonicalSenderId === application.canonicalSenderId &&
        event.args.organisationId === application.organisationId &&
        event.args.validUntil === args[2],
    });
  }

  /** Whether the registry lets this aggregator send with this name now. */
  async aggregatorAuthorised(name: string, aggregatorId: string): Promise<boolean> {
    try {
      if (!this.provider || !this.contract || (await this.provider.getNetwork()).chainId !== chainId) {
        throw new Error("Unexpected registry network");
      }
      return Boolean(await this.contract.isAggregatorAuthorized(name, aggregatorId));
    } catch {
      throw new ServiceUnavailableException("Registry lookup failed");
    }
  }

  /** Whether the registry has this name as active: registered, not revoked and not expired. */
  async senderActive(name: string): Promise<boolean> {
    try {
      if (!this.provider || !this.contract || (await this.provider.getNetwork()).chainId !== chainId) {
        throw new Error("Unexpected registry network");
      }
      return Boolean(await this.contract.isActive(name));
    } catch {
      throw new ServiceUnavailableException("Registry lookup failed");
    }
  }

  /** Signs setAggregatorAuthorization; the contract accepts it only for an active name. */
  async signAuthorisation(name: string, aggregatorId: string, authorised: boolean): Promise<string> {
    if (!this.signer || !this.provider || !this.contract) throw new ServiceUnavailableException();
    if (!await this.senderActive(name)) throw new ConflictException("Sender ID is not active on the registry");
    try {
      return await this.signVerifierCall(this.provider, this.signer, this.contract,
        async () => abi.encodeFunctionData("setAggregatorAuthorization", [name, aggregatorId, authorised]));
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException("Registry signer or RPC unavailable");
    }
  }

  async confirmAuthorisation(
    raw: string, name: string, aggregatorId: string, authorised: boolean,
  ): Promise<ChainReceipt> {
    const aggregator = aggregatorId.toLowerCase();
    return this.confirmVerifierCall(raw, {
      noun: "authorisation",
      call: "setAggregatorAuthorization",
      matchesCall: (args) => args[0] === name && String(args[1]).toLowerCase() === aggregator && args[2] === authorised,
      matchesEvent: (event) => event.name === "AggregatorAuthorizationUpdated" &&
        event.args.senderIdKey === keccak256(toUtf8Bytes(name)) &&
        String(event.args.aggregatorId).toLowerCase() === aggregator &&
        event.args.authorised === authorised,
    });
  }

  private async confirmVerifierCall(raw: string, expected: Expected): Promise<ChainReceipt> {
    try {
      return await this.reconcile(raw, expected);
    } catch (error) {
      // ethers errors can include a serialized signed transaction or RPC URL.
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException(`${capitalise(expected.noun)} confirmation unavailable, retry this application`);
    }
  }

  private async reconcile(raw: string, expected: Expected): Promise<ChainReceipt> {
    if (!this.provider || !this.signer || !this.address) throw new ServiceUnavailableException();
    const Noun = capitalise(expected.noun);
    const transaction = Transaction.from(raw);
    const hash = transaction.hash;
    const args = abi.decodeFunctionData(expected.call, transaction.data);
    if (!hash || transaction.chainId !== chainId || transaction.to !== this.address ||
        transaction.from !== this.signer.address || !expected.matchesCall(args) ||
        (await this.provider.getNetwork()).chainId !== chainId) {
      throw new ServiceUnavailableException(`Prepared ${expected.noun} does not match this deployment and approval`);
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
          throw new ServiceUnavailableException(`${Noun} broadcast uncertain, retry this application`);
        }
      }
      receipt ??= await this.provider.waitForTransaction(hash, 1, 15000);
    }
    if (!receipt) throw new ServiceUnavailableException(`${Noun} confirmation pending`);
    if (receipt.hash !== hash || receipt.to !== transaction.to || receipt.from !== transaction.from) {
      throw new ServiceUnavailableException("Registry receipt did not match the signed transaction");
    }
    if (receipt.status === 0) return { hash, outcome: "reverted" };
    const event = receipt.logs.some((log) => {
      if (log.address.toLowerCase() !== this.address?.toLowerCase()) return false;
      const decoded = abi.parseLog(log);
      return decoded !== null && expected.matchesEvent(decoded, args) &&
        decoded.args.verifier.toLowerCase() === this.signer?.address.toLowerCase();
    });
    if (receipt.status !== 1 || !event) throw new ServiceUnavailableException(`${Noun} receipt did not match approval`);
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
