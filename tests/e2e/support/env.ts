import { fileURLToPath } from "node:url";

/** Where the sandbox under test answers. run.mjs sets it; the default matches run.mjs. */
export const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:18080";

/** The `tokens` tool's output, saved by run.mjs. Never committed (.gitignore). */
export const tokensFile = process.env.E2E_TOKENS_FILE ?? fileURLToPath(new URL("../.auth/tokens.json", import.meta.url));
