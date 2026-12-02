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

export type SessionKindHint = "user" | "study" | "none" | null;

/**
 * Picks which cookie-refresh endpoint(s) to try during initial mount based on
 * the last known non-sensitive session kind hint. Avoids triggering a wasted
 * 401 on /auth/study-refresh for ordinary accounts and skips cookie refresh
 * on public pages when the user explicitly logged out ("none").
 */
export function resolveRefreshOrder(params: {
  hint: SessionKindHint;
  pathname: string | null | undefined;
  hasPresenceCookie?: boolean;
}): ("user" | "study")[] {
  const { hint, pathname, hasPresenceCookie } = params;
  const isProtected =
    Boolean(pathname?.startsWith("/dashboard")) ||
    Boolean(pathname?.startsWith("/account")) ||
    Boolean(pathname?.startsWith("/integrations"));

  if (hint === "none" && !isProtected) {
    return [];
  }
  if (hint === null && !isProtected && hasPresenceCookie === false) {
    return [];
  }
  if (hint === "user") {
    return ["user", "study"];
  }
  if (hint === "study") {
    return ["study", "user"];
  }
  return ["user", "study"];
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
