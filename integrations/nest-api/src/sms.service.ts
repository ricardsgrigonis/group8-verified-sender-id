import { Injectable } from "@nestjs/common";
import {
  decideSms,
  type SmsResult,
} from "../../../packages/sms-gateway-core/src/gateway.mjs";
import { CredentialsService } from "./credentials.service.js";
import { SnapshotService } from "./snapshot.service.js";

/** Shared by SMS decisions and the operator view so both use the same limit. */
export function maxSnapshotAgeSeconds(): number {
  const freshness = Number(process.env.MAX_SNAPSHOT_AGE_SECONDS ?? "60");
  if (!Number.isSafeInteger(freshness) || freshness < 1 || freshness > 3600) {
    throw new Error("Invalid trusted snapshot freshness setting");
  }
  return freshness;
}

@Injectable()
export class SmsService {
  constructor(
    private readonly snapshots: SnapshotService,
    private readonly credentials: CredentialsService,
  ) {}

  async check(
    operatorId: string,
    body: unknown,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<SmsResult> {
    const freshness = maxSnapshotAgeSeconds();
    try {
      return await decideSms({
        operatorId,
        body,
        headers,
        credentials: this.credentials.credentials,
        loadSnapshot: (id: string) => this.snapshots.loadSnapshot(id),
        maxSnapshotAgeSeconds: freshness,
      });
    } catch (error) {
      console.error("[nest-sms] operator snapshot lookup failed:",
        error instanceof Error ? error.message : "Unknown error");
      return {
        httpStatus: 503,
        body: {
          action: "BLOCK",
          reason: "SNAPSHOT_UNAVAILABLE",
          operatorId,
          snapshotBlockNumber: null,
        },
      };
    }
  }
}
