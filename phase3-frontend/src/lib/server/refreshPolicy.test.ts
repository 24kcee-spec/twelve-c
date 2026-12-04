import test from "node:test";
import assert from "node:assert/strict";
import { evaluateRefreshToken, REFRESH_ROTATION_GRACE_MS } from "./refreshPolicy";

test("evaluateRefreshToken accepts fresh unrevoked token and rejects missing or expired tokens", () => {
  const now = 1_000_000;
  assert.equal(evaluateRefreshToken(null, now), "reject");
  assert.equal(evaluateRefreshToken(undefined, now), "reject");
  assert.equal(
    evaluateRefreshToken({ expiresAt: now - 1, revoked: false, rotatedAt: null }, now),
    "reject"
  );
  assert.equal(
    evaluateRefreshToken({ expiresAt: now + 60_000, revoked: false, rotatedAt: null }, now),
    "issue_fresh_and_rotate"
  );
});

test("evaluateRefreshToken allows grace reissue within 30s of normal rotation, then rejects", () => {
  const rotatedAt = 500_000;
  const expiresAt = rotatedAt + 86_400_000;
  const rec = { expiresAt, revoked: true, rotatedAt };

  assert.equal(evaluateRefreshToken(rec, rotatedAt), "grace_reissue");
  assert.equal(evaluateRefreshToken(rec, rotatedAt + 1_500), "grace_reissue");
  assert.equal(evaluateRefreshToken(rec, rotatedAt + REFRESH_ROTATION_GRACE_MS), "grace_reissue");
  assert.equal(evaluateRefreshToken(rec, rotatedAt + REFRESH_ROTATION_GRACE_MS + 1), "reject");
});

test("evaluateRefreshToken gives zero grace to explicit logout or password reset (rotatedAt=null)", () => {
  const now = 500_000;
  assert.equal(
    evaluateRefreshToken({ expiresAt: now + 86_400_000, revoked: true, rotatedAt: null }, now),
    "reject"
  );
});
