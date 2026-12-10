import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import pg from "pg";
const { Pool } = pg;
import { PUBLIC_SNAPSHOT_QUERY, SNAPSHOT_QUERY } from "./snapshot-query.js";
import { postgresPassword } from "../../../packages/postgres-password/src/postgres-password.mjs";

type Snapshot = {
  operatorId: string;
  blockNumber: number;
  syncedAtEpochSeconds: number;
  registrations: unknown[];
  clientGrants: unknown[];
};

const OPERATORS = new Set(["LMT", "Tele2", "Bite"]);
export const PUBLIC_SNAPSHOT_LIMIT = 500;

export type PublicSnapshot = {
  operatorId: string;
  available: boolean;
  blockNumber: number | null;
  syncedAt: string | null;
  ageSeconds: number | null;
  maxAgeSeconds: number;
  fresh: boolean;
  registrationCount: number;
  registrations: unknown[];
};

export function isOperatorId(value: string): boolean {
  return OPERATORS.has(value);
}

function requiredEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Missing PostgreSQL configuration: ${key}`);
  return value;
}

/**
 * On-module lifecycle maintains ONE bounded connection pool for the process.
 * It never launches psql or opens a blockchain JSON-RPC connection per SMS.
 */
@Injectable()
export class SnapshotService implements OnModuleInit, OnModuleDestroy {
  private readonly pool: InstanceType<typeof Pool>;

  constructor() {
    const port = Number(process.env.PGPORT ?? "5432");
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
      throw new Error("Invalid PGPORT");
    }
    this.pool = new Pool({
      host: requiredEnv("PGHOST"),
      port,
      user: requiredEnv("PGUSER"),
      database: requiredEnv("PGDATABASE"),
      // From PGPASSWORD_FILE (a mounted secret) or PGPASSWORD.
      password: postgresPassword(),
      max: 8,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 3_000,
      query_timeout: 5_000,
      statement_timeout: 5_000,
      application_name: "group8-nest-sms-academic",
    });
    // Unexpected idle-client errors must not terminate the process.
    // Each decision still fails closed on its individual query error.
    this.pool.on("error", (error) => {
      console.error("[nest-sms] idle PostgreSQL connection error:", error.message);
    });
  }

  async onModuleInit(): Promise<void> {
    await this.ready();
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  async ready(): Promise<void> {
    await this.pool.query("SELECT 1");
  }

  async connect(): Promise<pg.PoolClient> {
    return this.pool.connect();
  }

  async loadSnapshot(operatorId: string): Promise<Snapshot | null> {
    // Reject caller-controlled identifiers BEFORE entering SQL. $1 binds
    // the known operator name, preventing SQL injection or cross-tenant reads.
    if (!OPERATORS.has(operatorId)) throw new Error("Unknown operator");
    const result = await this.pool.query<{ snapshot: unknown }>(SNAPSHOT_QUERY, [operatorId]);
    if (result.rows.length !== 1) return null;
    const snapshot = result.rows[0]!.snapshot;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw new Error("Invalid database operator snapshot");
    }
    const parsed = snapshot as Snapshot;
    if (parsed.operatorId !== operatorId ||
        !Number.isSafeInteger(parsed.blockNumber) ||
        !Number.isSafeInteger(parsed.syncedAtEpochSeconds) ||
        !Array.isArray(parsed.registrations) ||
        !Array.isArray(parsed.clientGrants)) {
      throw new Error("Invalid operator snapshot schema");
    }
    return parsed;
  }

  /**
   * Chain-derived registry rows and sync freshness for one operator, without
   * client grants. Freshness uses the same limit as the SMS decision.
   */
  async publicSnapshot(operatorId: string, maxAgeSeconds: number, nowEpochSeconds: number): Promise<PublicSnapshot> {
    if (!OPERATORS.has(operatorId)) throw new Error("Unknown operator");
    const { rows } = await this.pool.query<{
      block_number: string; synced_at_epoch_seconds: string; registration_count: string; registrations: unknown[];
    }>(PUBLIC_SNAPSHOT_QUERY, [operatorId, PUBLIC_SNAPSHOT_LIMIT]);
    const row = rows[0];
    if (!row) {
      return {
        operatorId, available: false, blockNumber: null, syncedAt: null, ageSeconds: null,
        maxAgeSeconds, fresh: false, registrationCount: 0, registrations: [],
      };
    }
    const synced = Number(row.synced_at_epoch_seconds);
    const age = Math.max(0, nowEpochSeconds - synced);
    return {
      operatorId,
      available: true,
      blockNumber: Number(row.block_number),
      syncedAt: new Date(synced * 1000).toISOString(),
      ageSeconds: age,
      maxAgeSeconds,
      fresh: synced <= nowEpochSeconds && age <= maxAgeSeconds,
      registrationCount: Number(row.registration_count),
      registrations: row.registrations,
    };
  }
}
