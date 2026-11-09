/**
 * Interface for the independently exercised M1 JavaScript SMS policy bridge.
 * Used by the staged NestJS TypeScript adapter; this file changes no runtime
 * behaviour or the existing 19/19 HTTP and gateway tests.
 */
export interface DigestCredential {
  id: string;
  sha256: string;
}
export interface TrustedCredentials {
  aggregators: Array<{ id: string; digest: Buffer }>;
  clients: Array<{ id: string; digest: Buffer }>;
}
export interface SmsDecision {
  action: "ALLOW" | "BLOCK";
  reason: string;
  operatorId: string;
  snapshotBlockNumber: number | null;
}
export interface SmsResult {
  httpStatus: number;
  body: SmsDecision | { error: string };
}
export declare const OPERATOR_IDS: readonly ["LMT", "Tele2", "Bite"];
export declare function validateCredentialConfig(value: unknown): TrustedCredentials;
export declare function decideSms(input: {
  operatorId: string;
  body: unknown;
  headers: Record<string, string | string[] | undefined>;
  credentials: TrustedCredentials;
  loadSnapshot: (operator: string) => Promise<unknown>;
  nowEpochSeconds?: number;
  maxSnapshotAgeSeconds?: number;
}): Promise<SmsResult>;
