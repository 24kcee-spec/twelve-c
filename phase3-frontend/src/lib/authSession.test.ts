import test from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "./types";
import {
  computeProactiveRefreshDelayMs,
  getExpiredRedirectPath,
  getStudyErrorMessage,
  isAuthRejectionStatus,
  isStudyEntryPath,
  isTokenExpiringSoon,
  parseJwtExpMs,
  resolveAuthEffectAction,
  resolveRefreshOrder,
  shouldClearSessionOnBootstrapOutcome,
} from "./authSession";

test("isStudyEntryPath detects /study and subpaths", () => {
  assert.equal(isStudyEntryPath("/study"), true);
  assert.equal(isStudyEntryPath("/study/start"), true);
  assert.equal(isStudyEntryPath("/dashboard"), false);
  assert.equal(isStudyEntryPath("/"), false);
  assert.equal(isStudyEntryPath(null), false);
});

test("resolveAuthEffectAction keeps study session intact when redirecting /study -> /dashboard without cookies", () => {
  const guest = { is_study_guest: true };

  // Step 1: Enter /study cold -> start a new study session.
  assert.equal(
    resolveAuthEffectAction({
      pathname: "/study",
      bootstrapped: true,
      hasToken: false,
      user: null,
    }),
    "start_study_session"
  );

  // Step 2: Study session succeeds and redirects to /dashboard -> MUST keep in-memory session!
  assert.equal(
    resolveAuthEffectAction({
      pathname: "/dashboard",
      bootstrapped: true,
      hasToken: true,
      user: guest,
    }),
    "keep_active_session"
  );

  // Step 3: Navigating inside dashboard, calculator, learn, tutorial preserves the session.
  for (const path of ["/dashboard/biz-1", "/dashboard/biz-1/new", "/tutorial", "/learn"]) {
    assert.equal(
      resolveAuthEffectAction({
        pathname: path,
        bootstrapped: true,
        hasToken: true,
        user: guest,
      }),
      "keep_active_session"
    );
  }
});

test("resolveAuthEffectAction reuses active study session if user returns to /study", () => {
  assert.equal(
    resolveAuthEffectAction({
      pathname: "/study",
      bootstrapped: true,
      hasToken: true,
      user: { is_study_guest: true },
    }),
    "reuse_study_session"
  );
});

test("resolveAuthEffectAction starts separate study session when regular account visits /study", () => {
  assert.equal(
    resolveAuthEffectAction({
      pathname: "/study",
      bootstrapped: true,
      hasToken: true,
      user: { is_study_guest: false },
    }),
    "start_study_session"
  );
});

test("resolveAuthEffectAction only bootstraps from cookies before initial bootstrap completes", () => {
  assert.equal(
    resolveAuthEffectAction({
      pathname: "/dashboard",
      bootstrapped: false,
      hasToken: false,
      user: null,
    }),
    "bootstrap_from_cookies"
  );

  assert.equal(
    resolveAuthEffectAction({
      pathname: "/login",
      bootstrapped: true,
      hasToken: false,
      user: null,
    }),
    "stay_logged_out"
  );
});

test("resolveRefreshOrder prioritizes hinted session kind and skips cookie ping on logged-out public pages", () => {
  assert.deepEqual(resolveRefreshOrder({ hint: "user", pathname: "/dashboard" }), ["user", "study"]);
  assert.deepEqual(resolveRefreshOrder({ hint: "study", pathname: "/dashboard" }), ["study", "user"]);
  assert.deepEqual(resolveRefreshOrder({ hint: "none", pathname: "/login" }), []);
  assert.deepEqual(resolveRefreshOrder({ hint: "none", pathname: "/" }), []);
  assert.deepEqual(resolveRefreshOrder({ hint: null, pathname: "/", hasPresenceCookie: false }), []);
  assert.deepEqual(resolveRefreshOrder({ hint: null, pathname: "/learn", hasPresenceCookie: false }), []);
  assert.deepEqual(resolveRefreshOrder({ hint: null, pathname: "/dashboard", hasPresenceCookie: false }), ["user", "study"]);
  assert.deepEqual(resolveRefreshOrder({ hint: "none", pathname: "/dashboard" }), ["user", "study"]);
});

test("getStudyErrorMessage explains rate limits and API details clearly", () => {
  assert.match(
    getStudyErrorMessage(new ApiError(429, "Too many requests")),
    /Too many research sessions/
  );
  assert.match(
    getStudyErrorMessage(new ApiError(503, "Database unavailable")),
    /Database unavailable/
  );
  assert.match(getStudyErrorMessage(new Error("network")), /Check the API connection/);
});

test("parseJwtExpMs decodes base64url JWT exp into milliseconds and rejects malformed tokens", () => {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "user-1", exp: 1_800_000_000 })).toString("base64url");
  const fakeJwt = `${header}.${payload}.signature`;

  assert.equal(parseJwtExpMs(fakeJwt), 1_800_000_000 * 1000);
  assert.equal(parseJwtExpMs("not-a-jwt"), null);
  assert.equal(parseJwtExpMs(null), null);
});

test("computeProactiveRefreshDelayMs and isTokenExpiringSoon schedule refresh ahead of expiry", () => {
  const now = 1_000_000;
  // 15 min lifetime -> 900_000ms ahead, with 90s lead -> 810_000ms delay
  assert.equal(computeProactiveRefreshDelayMs(now + 900_000, now, 90_000), 810_000);
  // Already inside lead window -> 5s minimum delay
  assert.equal(computeProactiveRefreshDelayMs(now + 30_000, now, 90_000), 5_000);
  assert.equal(computeProactiveRefreshDelayMs(null, now), null);

  assert.equal(isTokenExpiringSoon(now + 60_000, now, 120_000), true);
  assert.equal(isTokenExpiringSoon(now + 300_000, now, 120_000), false);
  assert.equal(isTokenExpiringSoon(null, now), false);
});

test("getExpiredRedirectPath routes study guests to /study?expired=1 and users to /login?expired=1", () => {
  assert.equal(getExpiredRedirectPath(true), "/study?expired=1");
  assert.equal(getExpiredRedirectPath(false), "/login?expired=1");
});

test("isAuthRejectionStatus and shouldClearSessionOnBootstrapOutcome preserve hints during transient 5xx failures", () => {
  assert.equal(isAuthRejectionStatus(401), true);
  assert.equal(isAuthRejectionStatus(403), true);
  assert.equal(isAuthRejectionStatus(503), false);
  assert.equal(shouldClearSessionOnBootstrapOutcome({ ok: false, authExpired: true }), true);
  assert.equal(shouldClearSessionOnBootstrapOutcome({ ok: false, authExpired: false }), false);
  assert.equal(shouldClearSessionOnBootstrapOutcome({ ok: true, authExpired: false }), false);
});

