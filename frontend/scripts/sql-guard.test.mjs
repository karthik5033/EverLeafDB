// node --experimental-strip-types --test scripts/sql-guard.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateGeneratedSql } from "../src/lib/sql-guard.ts";

test("accepts single SELECT / WITH and strips a trailing semicolon", () => {
  assert.equal(validateGeneratedSql("  SELECT 1;  "), "SELECT 1");
  assert.equal(validateGeneratedSql("with x as (select 1) select * from x"), "with x as (select 1) select * from x");
});

test("rejects writes, multiple statements, empty input and hidden columns", () => {
  for (const bad of ["", "DELETE FROM trees", "update trees set x=1", "SELECT 1; DROP TABLE trees", "select password_hash from users", "EXPLAIN SELECT 1"]) {
    assert.throws(() => validateGeneratedSql(bad), undefined, bad);
  }
});
