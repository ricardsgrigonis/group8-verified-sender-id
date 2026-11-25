/**
 * Where a service gets its PostgreSQL password.
 *
 * Two sources are supported, so both lab setups keep working:
 *   PGPASSWORD_FILE  path of a file holding only the password, such as a
 *                    Compose secret mounted at /run/secrets/db_app_password
 *   PGPASSWORD       the password itself in the environment (the older setup)
 *
 * The file wins when both are set, so a deployment can move to secret files
 * without first removing the variable. An empty value counts as not set.
 * One trailing newline in the file is ignored.
 *
 * psql does not understand PGPASSWORD_FILE. A service that starts psql passes
 * the returned value to the child process as PGPASSWORD.
 */
import { readFileSync } from "node:fs";

export function postgresPassword(env = process.env) {
  const file = env.PGPASSWORD_FILE;
  if (file) {
    let content;
    try {
      content = readFileSync(file, "utf8");
    } catch {
      throw new Error(`Cannot read the PostgreSQL password file ${file} (PGPASSWORD_FILE)`);
    }
    const password = content.replace(/\r?\n$/, "");
    if (!password) {
      throw new Error(`The PostgreSQL password file ${file} (PGPASSWORD_FILE) is empty`);
    }
    return password;
  }
  if (env.PGPASSWORD) return env.PGPASSWORD;
  throw new Error("Missing PostgreSQL configuration: set PGPASSWORD_FILE or PGPASSWORD");
}
