import test from "node:test";
import assert from "node:assert/strict";
import {
  extractBusinessId,
  getBusinessViewHref,
  getPublicBackLink,
  isDashboardArea,
  isRouteActive,
  normalizeBusinessView,
} from "./navigation";

test("isRouteActive matches exact paths and nested subpaths without false-positive root match", () => {
  assert.equal(isRouteActive("/", "/"), true);
  assert.equal(isRouteActive("/tutorial", "/"), false);
  assert.equal(isRouteActive("/tutorial", "/tutorial"), true);
  assert.equal(isRouteActive("/legal/privacy-policy", "/legal/privacy-policy"), true);
  assert.equal(isRouteActive("/legal/terms-of-service", "/legal/privacy-policy"), false);
});

test("isDashboardArea and extractBusinessId identify workspace routes cleanly", () => {
  assert.equal(isDashboardArea("/dashboard"), true);
  assert.equal(isDashboardArea("/dashboard/biz-123/new"), true);
  assert.equal(isDashboardArea("/learn"), false);
  assert.equal(extractBusinessId("/dashboard"), null);
  assert.equal(extractBusinessId("/dashboard/biz-123"), "biz-123");
  assert.equal(extractBusinessId("/dashboard/biz-123/new"), "biz-123");
});

test("business view helpers normalize and build clean URLs", () => {
  assert.equal(normalizeBusinessView(null), "overview");
  assert.equal(normalizeBusinessView("unknown"), "overview");
  assert.equal(normalizeBusinessView("reconciliation"), "reconciliation");
  assert.equal(normalizeBusinessView("history"), "history");
  assert.equal(getBusinessViewHref("biz-1", "overview"), "/dashboard/biz-1");
  assert.equal(getBusinessViewHref("biz-1", "reconciliation"), "/dashboard/biz-1?view=reconciliation");
  assert.equal(getBusinessViewHref("biz-1", "history"), "/dashboard/biz-1?view=history");
});

test("getPublicBackLink sends signed-in users to dashboard and guests home", () => {
  assert.deepEqual(getPublicBackLink(true), { href: "/dashboard", label: "Back to dashboard" });
  assert.deepEqual(getPublicBackLink(false), { href: "/", label: "Back to home" });
});
