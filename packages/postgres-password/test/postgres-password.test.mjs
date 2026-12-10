import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { postgresPassword } from "../src/postgres-password.mjs";

function withFile(content, run) {
  const directory = mkdtempSync(join(tmpdir(), "pg-password-"));
  const file = join(directory, "db_app_password");
  try {
    writeFileSync(file, content);
    return run(file, directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("the older setup still works: PGPASSWORD alone is used as is", () => {
  assert.equal(postgresPassword({ PGPASSWORD: "from-environment" }), "from-environment");
});

test("PGPASSWORD_FILE alone supplies the password", () => {
  withFile("from-file", (file) => {
    assert.equal(postgresPassword({ PGPASSWORD_FILE: file }), "from-file");
  });
});

test("the file wins when both are set", () => {
  withFile("from-file", (file) => {
    assert.equal(postgresPassword({ PGPASSWORD_FILE: file, PGPASSWORD: "from-environment" }), "from-file");
  });
});

test("one trailing newline is ignored, other whitespace is kept", () => {
  withFile("secret\n", (file) => assert.equal(postgresPassword({ PGPASSWORD_FILE: file }), "secret"));
  withFile("secret\r\n", (file) => assert.equal(postgresPassword({ PGPASSWORD_FILE: file }), "secret"));
  withFile(" two words \n", (file) => assert.equal(postgresPassword({ PGPASSWORD_FILE: file }), " two words "));
});

test("an empty PGPASSWORD_FILE value falls back to PGPASSWORD", () => {
  assert.equal(postgresPassword({ PGPASSWORD_FILE: "", PGPASSWORD: "from-environment" }), "from-environment");
});

test("a named file that is missing or empty is an error, not a silent fallback", () => {
  withFile("", (file, directory) => {
    assert.throws(() => postgresPassword({ PGPASSWORD_FILE: file, PGPASSWORD: "from-environment" }), /is empty/);
    assert.throws(
      () => postgresPassword({ PGPASSWORD_FILE: join(directory, "absent"), PGPASSWORD: "from-environment" }),
      /Cannot read/,
    );
  });
});

test("an error names the file but never the password", () => {
  withFile("", (file) => {
    assert.throws(() => postgresPassword({ PGPASSWORD_FILE: file, PGPASSWORD: "do-not-print" }), (error) => {
      assert.ok(error.message.includes(file));
      assert.ok(!error.message.includes("do-not-print"));
      return true;
    });
  });
});

test("neither source set is reported clearly", () => {
  assert.throws(() => postgresPassword({}), /set PGPASSWORD_FILE or PGPASSWORD/);
  assert.throws(() => postgresPassword({ PGPASSWORD: "" }), /set PGPASSWORD_FILE or PGPASSWORD/);
});
