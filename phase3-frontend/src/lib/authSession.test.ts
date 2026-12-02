import test from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "./types";
import {
  getStudyErrorMessage,
  isStudyEntryPath,
  resolveAuthEffectAction,
  resolveRefreshOrder,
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
