import { ApiError, UserOut } from "./types";

export type AuthEffectAction =
  | "reuse_study_session"
  | "start_study_session"
  | "bootstrap_from_cookies"
  | "keep_active_session"
  | "stay_logged_out";

export function isStudyEntryPath(pathname: string | null | undefined): boolean {
  return pathname === "/study" || Boolean(pathname?.startsWith("/study/"));
}

/**
 * Pure state-transition decision for AuthProvider's route effect.
 *
 * Crucially, once an authenticated user (regular or anonymous study guest)
 * already has an in-memory access token, client-side navigation must NOT
 * wipe that token or force a refresh-cookie round-trip on every route change.
 * Otherwise, any browser that blocks third-party cookies (Safari, Incognito,
 * strict tracking protection) drops the study session immediately after
 * /study redirects to /dashboard.
 */
export function resolveAuthEffectAction(params: {
  pathname: string | null | undefined;
  bootstrapped: boolean;
  hasToken: boolean;
  user: Pick<UserOut, "is_study_guest"> | null;
}): AuthEffectAction {
  const { pathname, bootstrapped, hasToken, user } = params;

  if (isStudyEntryPath(pathname)) {
    if (user?.is_study_guest && hasToken) {
      return "reuse_study_session";
    }
    return "start_study_session";
  }

  if (!bootstrapped) {
    return "bootstrap_from_cookies";
  }

  if (hasToken && user !== null) {
    return "keep_active_session";
  }

  return "stay_logged_out";
}

export function getStudyErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) {
      return "Too many research sessions were started from this connection. Wait a minute and try again.";
    }
    if (typeof err.detail === "string" && err.detail.trim()) {
      return `Could not start the research session (${err.detail}).`;
    }
  }
  return "Twelve C could not start the research session. Check the API connection and try again.";
}
