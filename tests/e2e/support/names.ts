import { randomInt } from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * A Sender ID no test has used before. Registered names stay on the chain
 * forever, so every test that registers one makes up a new one. Eight
 * characters, starting with letters, far from the protected demo names.
 */
export function uniqueSenderId(prefix = "E2E"): string {
  let suffix = "";
  while (suffix.length < 8 - prefix.length) suffix += ALPHABET[randomInt(ALPHABET.length)];
  return prefix + suffix;
}
