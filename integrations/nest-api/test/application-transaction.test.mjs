import assert from "node:assert/strict";
import test from "node:test";
import { ApplicationService } from "../dist/application.service.js";

const applicationId = "550e8400-e29b-41d4-a716-446655440000";
const applicant = { role: "applicant", id: "applicant-a", organisation: "demo-a" };

for (const rollbackFails of [false, true]) {
  const scenario = rollbackFails
    ? "a failed rollback discards the connection and preserves the application error"
    : "a confirmed rollback returns the connection for reuse";
  test(scenario, async () => {
    const statements = [];
    const releases = [];
    const client = {
      async query(sql) {
        const command = sql.trim().split(/\s+/, 1)[0];
        statements.push(command);
        if (command === "ROLLBACK" && rollbackFails) throw new Error("Connection lost during rollback");
        return { rowCount: 0, rows: [] };
      },
      release(discard = false) { releases.push(discard); },
    };
    const service = new ApplicationService({ connect: async () => client });

    await assert.rejects(service.get(applicationId, applicant), (error) =>
      error.message === "Application not found" && error.getStatus() === 404);
    assert.deepEqual(statements, ["BEGIN", "SELECT", "ROLLBACK"]);
    assert.deepEqual(releases, [rollbackFails]);
  });
}
