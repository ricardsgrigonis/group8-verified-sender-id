/**
 * Whether a review token belongs to the actor whose row it was pasted into.
 * Pure, so it can be unit-tested without React.
 */
import type { SessionIdentity } from "./api.ts";

export type ActorCheckError = "WRONG_ROLE" | "WRONG_ACTOR";

export function actorMismatch(
  row: { id: string; role: string },
  token: Pick<SessionIdentity, "id" | "role">,
): ActorCheckError | null {
  if (token.role !== row.role) return "WRONG_ROLE";
  // Same role, another actor: applicant B's token in applicant A's row.
  if (token.id !== row.id) return "WRONG_ACTOR";
  return null;
}
