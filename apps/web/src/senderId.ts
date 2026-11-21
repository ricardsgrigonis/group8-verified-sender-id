/**
 * Client-side hints that mirror the SenderRegistry contract profile
 * (packages/application-review/src/workflow.mts canonicalizeSenderId).
 * The API remains the authority; these only explain problems while typing.
 */
export type SenderIdChecks = {
  length: boolean;
  characters: boolean;
  edges: boolean;
  letter: boolean;
};

export function checkSenderId(value: string): SenderIdChecks {
  return {
    length: value.length >= 3 && value.length <= 11,
    characters: value.length > 0 && !/[^A-Za-z0-9 -]/.test(value),
    edges: /^[A-Za-z0-9](.*[A-Za-z0-9])?$/.test(value),
    letter: /[A-Za-z]/.test(value),
  };
}

export function isValidSenderId(value: string): boolean {
  return Object.values(checkSenderId(value)).every(Boolean);
}

export function canonicalSenderId(value: string): string {
  return value.toLowerCase();
}
