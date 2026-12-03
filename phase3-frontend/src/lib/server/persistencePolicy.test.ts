import test from "node:test";
import assert from "node:assert/strict";
import { isStatelessPluginRequest } from "./persistencePolicy";

test("permits the connector catalog in session-only mode", () => {
  assert.equal(isStatelessPluginRequest(["plugins"], "GET"), true);
});

test("permits only TinyFish settings and run requests in session-only mode", () => {
  assert.equal(isStatelessPluginRequest(["plugins", "tinyfish"], "PATCH"), true);
  assert.equal(isStatelessPluginRequest(["plugins", "tinyfish", "run"], "POST"), true);
});

test("keeps accounting APIs and unrelated connector actions fail-closed", () => {
  assert.equal(isStatelessPluginRequest(["businesses"], "GET"), false);
  assert.equal(isStatelessPluginRequest(["auth", "study-refresh"], "POST"), false);
  assert.equal(isStatelessPluginRequest(["plugins", "render", "deploy"], "POST"), false);
  assert.equal(isStatelessPluginRequest(["plugins", "tinyfish", "run"], "GET"), false);
  assert.equal(isStatelessPluginRequest(["plugins", "tinyfish"], "POST"), false);
});
