import test from "node:test";
import assert from "node:assert/strict";
import { isPgEnabled, normalizePgConnectionString } from "./pgAdapter";

test("normalizePgConnectionString accepts PostgreSQL URLs and removes driver wrappers", () => {
  assert.equal(
    normalizePgConnectionString("postgresql+psycopg://user:pass@db.example.net:5432/twelvec"),
    "postgresql://user:pass@db.example.net:5432/twelvec"
  );
  assert.equal(
    normalizePgConnectionString("postgres://user:pass@db.example.net/twelvec"),
    "postgres://user:pass@db.example.net/twelvec"
  );
});

test("normalizePgConnectionString rejects missing, non-PostgreSQL and placeholder URLs", () => {
  assert.equal(normalizePgConnectionString(undefined), null);
  assert.equal(normalizePgConnectionString(""), null);
  assert.equal(normalizePgConnectionString("sqlite:///:memory:"), null);
  assert.equal(normalizePgConnectionString("postgresql://user:pass@host/dbname"), null);
});

test("isPgEnabled can recover when DATABASE_URL is added after an earlier missing configuration", () => {
  const previous = process.env.DATABASE_URL;
  try {
    delete process.env.DATABASE_URL;
    assert.equal(isPgEnabled(), false);
    process.env.DATABASE_URL = "postgresql://user:pass@db.example.net:5432/twelvec";
    assert.equal(isPgEnabled(), true);
    process.env.DATABASE_URL = "not-a-database-url";
    assert.equal(isPgEnabled(), false);
  } finally {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});
