import { BadRequestException } from "@nestjs/common";

/**
 * Query parsing for GET /applications. Kept free of database and HTTP state
 * so the rules can be unit-tested against the compiled module.
 */
export const APPLICATION_STATUSES = [
  "SUBMITTED", "UNDER_REVIEW", "REJECTED", "APPEALED", "APPROVED_PENDING_CHAIN", "ACTIVE",
] as const;
export type ListedStatus = (typeof APPLICATION_STATUSES)[number];

export type ListCursor = { createdAt: string; id: string };
export type ListQuery = { statuses: ListedStatus[] | null; before: ListCursor | null; limit: number };

export const DEFAULT_LIST_LIMIT = 25;
export const MAX_LIST_LIMIT = 100;

const ALLOWED_KEYS = new Set(["status", "limit", "before"]);
// created_at is rendered by PostgreSQL in UTC with microseconds; see LIST_APPLICATIONS.
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function single(query: Record<string, unknown>, key: string): string | undefined {
  const value = query[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new BadRequestException(`Query parameter ${key} must appear once`);
  return value;
}

export function encodeListCursor(cursor: ListCursor): string {
  return Buffer.from(`${cursor.createdAt}|${cursor.id}`, "utf8").toString("base64url");
}

export function decodeListCursor(value: string): ListCursor {
  const invalid = () => new BadRequestException("Invalid application list cursor");
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(value)) throw invalid();
  const [createdAt, id, ...rest] = Buffer.from(value, "base64url").toString("utf8").split("|");
  if (rest.length || !createdAt || !id || !CURSOR_TIME.test(createdAt) || !UUID.test(id)) throw invalid();
  if (Number.isNaN(Date.parse(createdAt))) throw invalid();
  return { createdAt, id };
}

export function parseListQuery(query: Record<string, unknown> | undefined): ListQuery {
  const input = query ?? {};
  for (const key of Object.keys(input)) {
    if (!ALLOWED_KEYS.has(key)) throw new BadRequestException(`Unknown query parameter ${key}`);
  }

  const status = single(input, "status");
  let statuses: ListedStatus[] | null = null;
  if (status !== undefined) {
    const parts = status.split(",");
    if (parts.some((part) => !(APPLICATION_STATUSES as readonly string[]).includes(part))) {
      throw new BadRequestException("Unknown application status filter");
    }
    statuses = [...new Set(parts as ListedStatus[])];
  }

  const rawLimit = single(input, "limit");
  let limit = DEFAULT_LIST_LIMIT;
  if (rawLimit !== undefined) {
    if (!/^[0-9]{1,3}$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > MAX_LIST_LIMIT) {
      throw new BadRequestException(`Limit must be between 1 and ${MAX_LIST_LIMIT}`);
    }
    limit = Number(rawLimit);
  }

  const rawBefore = single(input, "before");
  const before = rawBefore === undefined ? null : decodeListCursor(rawBefore);
  return { statuses, before, limit };
}
