export const REFRESH_ROTATION_GRACE_MS = 30_000;

export interface RefreshRecordLike {
  expiresAt: number;
  revoked: boolean;
  rotatedAt?: number | null;
}

export type RefreshTokenDisposition =
  | "issue_fresh_and_rotate"
  | "grace_reissue"
  | "reject";

/**
 * Evaluates whether a presented refresh token should rotate normally,
 * be tolerated once within a brief post-rotation grace window (for concurrent
 * browser tabs or reloads that aborted before Set-Cookie persisted), or be rejected.
 *
 * Explicit logouts and password resets set `revoked = true` with `rotatedAt = null`,
 * giving them zero grace window.
 */
export function evaluateRefreshToken(
  record: RefreshRecordLike | null | undefined,
  nowMs: number = Date.now()
): RefreshTokenDisposition {
  if (!record) return "reject";
  if (!Number.isFinite(record.expiresAt) || record.expiresAt < nowMs) {
    return "reject";
  }
  if (!record.revoked) {
    return "issue_fresh_and_rotate";
  }
  if (
    record.rotatedAt !== null &&
    record.rotatedAt !== undefined &&
    Number.isFinite(record.rotatedAt)
  ) {
    const elapsed = nowMs - record.rotatedAt;
    if (elapsed >= 0 && elapsed <= REFRESH_ROTATION_GRACE_MS) {
      return "grace_reissue";
    }
  }
  return "reject";
}
