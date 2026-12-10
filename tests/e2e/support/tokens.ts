import { readFileSync } from "node:fs";
import { tokensFile } from "./env.ts";

export type Actor = "applicant-a" | "applicant-b" | "reviewer-a" | "reviewer-b";
export type SmsKey = "aggregatorA" | "aggregatorB" | "clientGood" | "clientOther";

/** The synthetic credentials the sandbox's `tokens` tool prints. */
type Tokens = {
  review: Record<Actor, string>;
  sms: Record<SmsKey, string> & { senderId: string };
};

let loaded: Tokens | null = null;

export function tokens(): Tokens {
  loaded ??= JSON.parse(readFileSync(tokensFile, "utf8")) as Tokens;
  return loaded;
}

/** The seeded demo name: the only one with an authorised aggregator and client grant. */
export function seededSender(): string {
  return tokens().sms.senderId;
}
