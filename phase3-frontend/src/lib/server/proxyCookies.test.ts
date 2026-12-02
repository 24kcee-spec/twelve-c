import test from "node:test";
import assert from "node:assert/strict";
import { rewriteUpstreamSetCookie } from "./proxyCookies";

test("rewriteUpstreamSetCookie rewrites Path=/auth to /api/auth and strips Domain on HTTPS", () => {
  const raw =
    "study_refresh_token=abc123; HttpOnly; Domain=backend.internal; Path=/auth; Max-Age=2592000; SameSite=Lax";
  const rewritten = rewriteUpstreamSetCookie(raw, true);

  assert.match(rewritten, /^study_refresh_token=abc123;/);
  assert.match(rewritten, /\bPath=\/api\/auth\b/);
  assert.doesNotMatch(rewritten, /\bDomain=/i);
  assert.match(rewritten, /\bSecure\b/);
  assert.match(rewritten, /\bSameSite=Lax\b/);
});

test("rewriteUpstreamSetCookie rewrites /auth subpaths and downgrades SameSite=None over HTTP", () => {
  const raw =
    "refresh_token=xyz789; HttpOnly; Path=/auth/refresh; Secure; SameSite=None";
  const rewritten = rewriteUpstreamSetCookie(raw, false);

  assert.match(rewritten, /\bPath=\/api\/auth\/refresh\b/);
  assert.doesNotMatch(rewritten, /\bSecure\b/);
  assert.match(rewritten, /\bSameSite=Lax\b/);
});

test("rewriteUpstreamSetCookie adds default Path=/api/auth, Secure, and SameSite=None when missing over HTTPS", () => {
  const rewritten = rewriteUpstreamSetCookie("study_refresh_token=tok; HttpOnly", true);

  assert.match(rewritten, /\bPath=\/api\/auth\b/);
  assert.match(rewritten, /\bSecure\b/);
  assert.match(rewritten, /\bSameSite=None\b/);
});


test("getBackendTargetPath maps the frontend health endpoint to the FastAPI root", async () => {
  const { getBackendTargetPath } = await import("./proxyCookies");
  assert.equal(getBackendTargetPath(["health"], "GET"), "/");
  assert.equal(getBackendTargetPath(["auth", "study-refresh"], "POST"), "/auth/study-refresh");
  assert.equal(getBackendTargetPath(["businesses"], "GET"), "/businesses");
});
