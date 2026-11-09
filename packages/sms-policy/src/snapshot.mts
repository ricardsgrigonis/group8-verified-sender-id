/**
 * Pure, replayable registry event projection for one independently synced operator.
 *
 * The caller must fetch finalised, ABI-decoded logs from the configured contract
 * and chain, check RPC block hashes, then persist the resulting state and cursor
 * atomically. This reducer does not talk to Besu or provide identity checks.
 */
import {
  canonicalizeSenderId,
  type ClientSenderGrant,
  type OperatorSnapshot,
  type SenderRegistration,
} from "./evaluate.mts";

export type EventPosition = Readonly<{
  blockNumber: number;
  logIndex: number;
  blockHash: string;
}>;

export type RegistryEvent =
  | Readonly<EventPosition & {
      kind: "SenderRegistered";
      senderIdKey: string;
      canonicalSenderId: string;
      organisationId: string;
      validUntilEpochSeconds: number;
    }>
  | Readonly<EventPosition & {
      kind: "AggregatorAuthorizationUpdated";
      senderIdKey: string;
      aggregatorId: string;
      authorised: boolean;
    }>
  | Readonly<EventPosition & {
      kind: "SenderRevoked";
      senderIdKey: string;
    }>;

export type RegistryScanBatch = Readonly<{
  chainId: number;
  registryAddress: string;
  fromBlock: number;
  toBlock: number;
  /** Hash of the previously committed scan tip; null only at initial scan. */
  previousBlockHash: string | null;
  toBlockHash: string;
  /** Trusted observation time for the completed scan, not an on-chain timestamp. */
  syncedAtEpochSeconds: number;
  /** ABI-decoded logs in ascending (blockNumber, logIndex) order. */
  events: readonly RegistryEvent[];
}>;

export type OperatorSyncState = Readonly<{
  operatorId: string;
  chainId: number;
  registryAddress: string;
  lastScannedBlock: number;
  lastScannedBlockHash: string | null;
  syncedAtEpochSeconds: number;
  registrationsByKey: Readonly<Record<string, SenderRegistration>>;
}>;

const BLOCK_HASH = /^0x[0-9a-fA-F]{64}$/;
const SENDER_KEY = BLOCK_HASH;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const natural = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

/** Starts before genesis; no SMS snapshot can be created until at least one scan. */
export function emptyOperatorState(
  operatorId: string,
  chainId: number,
  registryAddress: string,
): OperatorSyncState {
  if (!operatorId || !natural(chainId) || !ADDRESS.test(registryAddress)) {
    throw new Error("Invalid operator, chain ID or deployed registry address");
  }
  return {
    operatorId,
    chainId,
    registryAddress: registryAddress.toLowerCase(),
    lastScannedBlock: -1,
    lastScannedBlockHash: null,
    syncedAtEpochSeconds: 0,
    registrationsByKey: {},
  };
}

/**
 * Apply a complete, contiguous range of *scanned blocks* (not necessarily
 * blocks containing registry events). Reject cursor gaps, inconsistent history,
 * malformed events and illegal event transitions rather than silently advancing.
 */
export function applyRegistryScan(
  state: OperatorSyncState,
  batch: RegistryScanBatch,
): OperatorSyncState {
  if (batch.chainId !== state.chainId ||
      batch.registryAddress.toLowerCase() !== state.registryAddress) {
    throw new Error("Registry chain or contract mismatch");
  }
  if (!natural(batch.fromBlock) || !natural(batch.toBlock) ||
      batch.fromBlock !== state.lastScannedBlock + 1 ||
      batch.toBlock < batch.fromBlock) {
    throw new Error("Scan cursor is not contiguous");
  }
  if (batch.previousBlockHash !== state.lastScannedBlockHash ||
      !BLOCK_HASH.test(batch.toBlockHash)) {
    throw new Error("Scan parent hash does not match committed history");
  }
  if (!natural(batch.syncedAtEpochSeconds) ||
      batch.syncedAtEpochSeconds < state.syncedAtEpochSeconds) {
    throw new Error("Invalid or decreasing sync timestamp");
  }

  // All edits are on a fresh record map; any error leaves the input unchanged.
  const records: Record<string, SenderRegistration> = { ...state.registrationsByKey };
  let lastBlock = batch.fromBlock;
  let lastLog = -1;
  for (const event of batch.events) {
    if (!natural(event.blockNumber) || !natural(event.logIndex) ||
        event.blockNumber < batch.fromBlock || event.blockNumber > batch.toBlock ||
        !BLOCK_HASH.test(event.blockHash)) {
      throw new Error("Registry event position is outside the scanned range");
    }
    if (event.blockNumber < lastBlock ||
        (event.blockNumber === lastBlock && event.logIndex <= lastLog)) {
      throw new Error("Registry logs are duplicated or out of order");
    }
    if (event.blockNumber === batch.toBlock &&
        event.blockHash.toLowerCase() !== batch.toBlockHash.toLowerCase()) {
      throw new Error("Event block hash differs from the scanned tip");
    }
    lastBlock = event.blockNumber;
    lastLog = event.logIndex;

    if (!SENDER_KEY.test(event.senderIdKey)) {
      throw new Error("Invalid senderIdKey in registry log");
    }
    const key = event.senderIdKey.toLowerCase();
    const existing = records[key];
    switch (event.kind) {
      case "SenderRegistered": {
        if (existing !== undefined ||
            canonicalizeSenderId(event.canonicalSenderId) !== event.canonicalSenderId ||
            !event.organisationId || !natural(event.validUntilEpochSeconds) ||
            Object.values(records).some((r) => r.canonicalSenderId === event.canonicalSenderId)) {
          throw new Error("Invalid or duplicate registration event");
        }
        records[key] = {
          canonicalSenderId: event.canonicalSenderId,
          organisationId: event.organisationId,
          status: "ACTIVE",
          validUntilEpochSeconds: event.validUntilEpochSeconds,
          authorisedAggregatorIds: [],
        };
        break;
      }
      case "AggregatorAuthorizationUpdated": {
        if (!existing || existing.status !== "ACTIVE" || !event.aggregatorId ||
            typeof event.authorised !== "boolean") {
          throw new Error("Aggregator permission update for unknown or inactive sender");
        }
        const ids = new Set(existing.authorisedAggregatorIds);
        if (event.authorised) ids.add(event.aggregatorId);
        else ids.delete(event.aggregatorId);
        records[key] = { ...existing, authorisedAggregatorIds: [...ids] };
        break;
      }
      case "SenderRevoked": {
        if (!existing || existing.status !== "ACTIVE") {
          throw new Error("Revocation for unknown or already revoked sender");
        }
        records[key] = { ...existing, status: "REVOKED" };
        break;
      }
      default: {
        throw new Error("Unknown registry event kind");
      }
    }
  }
  return {
    ...state,
    registrationsByKey: records,
    lastScannedBlock: batch.toBlock,
    lastScannedBlockHash: batch.toBlockHash.toLowerCase(),
    syncedAtEpochSeconds: batch.syncedAtEpochSeconds,
  };
}

/**
 * Convert the on-chain projection into an operator snapshot, supplying
 * independently authorised client grants from the *off-chain* service.
 * Returns null before the initial successful scan.
 */
export function toOperatorSnapshot(
  state: OperatorSyncState,
  clientGrants: readonly ClientSenderGrant[],
): OperatorSnapshot | null {
  if (state.lastScannedBlock < 0) return null;
  return {
    operatorId: state.operatorId,
    blockNumber: state.lastScannedBlock,
    syncedAtEpochSeconds: state.syncedAtEpochSeconds,
    registrations: Object.values(state.registrationsByKey),
    clientGrants,
  };
}
