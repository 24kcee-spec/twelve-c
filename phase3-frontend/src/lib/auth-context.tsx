"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import {
  api,
  getAccessTokenExpMs,
  hasAccessToken,
  onAccessTokenChange,
  onSessionExpired,
  refreshActiveSession,
  setAccessToken,
  setStudySessionMode,
} from "./api";
import {
  computeProactiveRefreshDelayMs,
  getExpiredRedirectPath,
  getStudyErrorMessage,
  isStudyEntryPath,
  isTokenExpiringSoon,
  resolveAuthEffectAction,
  resolveRefreshOrder,
  SessionKindHint,
} from "./authSession";
import { clearWorkspaceCache } from "./workspaceCache";
import { AccessTokenResponse, MfaRequiredResponse, TokenPair, UserOut } from "./types";

const MFA_PENDING_KEY = "twelvec_mfa_pending";
const SESSION_KIND_KEY = "twelvec_session_kind";
const SESSION_PRESENCE_COOKIE = "twelvec_session_presence";

function readPresenceCookie(): "user" | "study" | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${SESSION_PRESENCE_COOKIE}=`));
  if (!match) return null;
  const val = decodeURIComponent(match.slice(SESSION_PRESENCE_COOKIE.length + 1));
  return val === "user" || val === "study" ? val : null;
}

function readSessionHint(): SessionKindHint {
  if (typeof window === "undefined") return null;
  const cookiePresence = readPresenceCookie();
  if (cookiePresence) return cookiePresence;
  try {
    const raw = window.sessionStorage.getItem(SESSION_KIND_KEY);
    if (raw === "user" || raw === "study" || raw === "none") return raw;
  } catch {
    // Ignore storage access errors in restricted frames
  }
  return null;
}

function writeSessionHint(kind: Exclude<SessionKindHint, null>) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SESSION_KIND_KEY, kind);
  } catch {
    // Ignore storage access errors
  }
}

function isMfaRequired(
  res: TokenPair | AccessTokenResponse | MfaRequiredResponse
): res is MfaRequiredResponse {
  return (res as MfaRequiredResponse).mfa_required === true;
}

interface AuthContextType {
  user: UserOut | null;
  loading: boolean;
  isLoggingOut: boolean;
  studyError: string | null;
  sessionExpiredRedirect: string | null;
  startStudySession: () => Promise<void>;
  register: (email: string, password: string) => Promise<UserOut>;
  login: (email: string, password: string) => Promise<{ mfaRequired: boolean }>;
  loginWithGoogle: (idToken: string) => Promise<{ mfaRequired: boolean }>;
  completeMfaLogin: (pendingToken: string, code: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserOut | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [isLoggingOut, setIsLoggingOut] = useState<boolean>(false);
  const [studyError, setStudyError] = useState<string | null>(null);
  const [sessionExpiredRedirect, setSessionExpiredRedirect] = useState<string | null>(null);
  const [tokenExpMs, setTokenExpMs] = useState<number | null>(() => getAccessTokenExpMs());
  const pathname = usePathname();

  const userRef = useRef<UserOut | null>(null);
  userRef.current = user;

  // Tracks whether the initial mount cookie check has completed (or been
  // superseded by /study or login). Monotonically bumped epoch ensures stale
  // background refresh checks can never overwrite a newer login/study session.
  const bootstrappedRef = useRef(false);
  const bootstrapInFlightRef = useRef(false);
  const authEpochRef = useRef(0);
  const studyStartInFlightRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const unsubToken = onAccessTokenChange((nextExpMs) => {
      setTokenExpMs(nextExpMs);
    });
    const unsubExpired = onSessionExpired((kind) => {
      if (!userRef.current && !hasAccessToken()) return;
      const isStudy = userRef.current?.is_study_guest ?? (kind === "study");
      bootstrappedRef.current = true;
      bootstrapInFlightRef.current = false;
      authEpochRef.current += 1;
      clearWorkspaceCache();
      writeSessionHint("none");
      setAccessToken(null);
      setStudySessionMode(false);
      setSessionExpiredRedirect(getExpiredRedirectPath(isStudy));
      setUser(null);
      setLoading(false);
    });
    return () => {
      unsubToken();
      unsubExpired();
    };
  }, []);

  useEffect(() => {
    if (!user || tokenExpMs === null) return;
    const delayMs = computeProactiveRefreshDelayMs(tokenExpMs);
    let timerId: ReturnType<typeof setTimeout> | null = null;
    if (delayMs !== null) {
      timerId = setTimeout(() => {
        void refreshActiveSession();
      }, delayMs);
    }

    const handleResume = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (isTokenExpiringSoon(getAccessTokenExpMs())) {
        void refreshActiveSession();
      }
    };

    document.addEventListener("visibilitychange", handleResume);
    window.addEventListener("focus", handleResume);

    return () => {
      if (timerId !== null) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", handleResume);
      window.removeEventListener("focus", handleResume);
    };
  }, [user, tokenExpMs]);

  useEffect(() => {
    if (isLoggingOut && (pathname === "/" || pathname === "/login")) {
      setIsLoggingOut(false);
    }
  }, [isLoggingOut, pathname]);

  const refreshUser = useCallback(async () => {
    try {
      const me = await api.me();
      setUser(me);
    } catch {
      setUser(null);
    }
  }, []);

  const startStudySession = useCallback(async () => {
    if (studyStartInFlightRef.current) {
      return studyStartInFlightRef.current;
    }

    const run = (async () => {
      bootstrappedRef.current = true;
      bootstrapInFlightRef.current = false;
      const epoch = ++authEpochRef.current;
      clearWorkspaceCache();
      writeSessionHint("study");
      setIsLoggingOut(false);
      setSessionExpiredRedirect(null);
      setLoading(true);
      setStudyError(null);
      setAccessToken(null);
      setUser(null);
      setStudySessionMode(true);

      try {
        const tokens = await api.createStudySession();
        if (authEpochRef.current !== epoch) return;

        setAccessToken(tokens.access_token);
        const me = await api.me();
        if (authEpochRef.current !== epoch) return;

        if (!me.is_study_guest) {
          throw new Error("The API did not return an anonymous research session.");
        }
        setUser(me);
      } catch (err) {
        if (authEpochRef.current !== epoch) return;
        setAccessToken(null);
        setUser(null);
        setStudySessionMode(false);
        setStudyError(getStudyErrorMessage(err));
      } finally {
        if (authEpochRef.current === epoch) {
          setLoading(false);
        }
        studyStartInFlightRef.current = null;
      }
    })();

    studyStartInFlightRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    if (
      isStudyEntryPath(pathname) &&
      !userRef.current &&
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("expired") === "1"
    ) {
      bootstrappedRef.current = true;
      bootstrapInFlightRef.current = false;
      setLoading(false);
      return;
    }

    const action = resolveAuthEffectAction({
      pathname,
      bootstrapped: bootstrappedRef.current,
      hasToken: hasAccessToken(),
      user: userRef.current,
    });

    if (action === "reuse_study_session") {
      setStudyError(null);
      setLoading(false);
      return;
    }

    if (action === "start_study_session") {
      void startStudySession();
      return;
    }

    if (action === "keep_active_session" || action === "stay_logged_out") {
      if (!bootstrapInFlightRef.current) {
        setLoading(false);
      }
      return;
    }

    // action === "bootstrap_from_cookies": runs once on initial mount when not on /study.
    bootstrappedRef.current = true;
    bootstrapInFlightRef.current = true;
    const epoch = authEpochRef.current;

    (async () => {
      const presenceCookie = readPresenceCookie();
      const order = resolveRefreshOrder({
        hint: readSessionHint(),
        pathname,
        hasPresenceCookie: presenceCookie !== null,
      });
      if (order.length === 0) {
        if (authEpochRef.current === epoch) {
          bootstrapInFlightRef.current = false;
          setLoading(false);
        }
        return;
      }

      setLoading(true);
      setStudyError(null);
      try {
        let tokens: AccessTokenResponse | null = null;
        let isStudyGuest = false;
        for (const kind of order) {
          try {
            tokens =
              kind === "study" ? await api.refreshStudySession() : await api.refresh();
            isStudyGuest = kind === "study";
            break;
          } catch {
            // Try the next cookie type if available
          }
        }
        if (!tokens) {
          throw new Error("No active session");
        }

        if (authEpochRef.current !== epoch) return;
        writeSessionHint(isStudyGuest ? "study" : "user");
        setSessionExpiredRedirect(null);
        setStudySessionMode(isStudyGuest);
        setAccessToken(tokens.access_token);
        const me = await api.me();
        if (authEpochRef.current === epoch) {
          setUser(me);
        }
      } catch {
        if (authEpochRef.current !== epoch) return;
        writeSessionHint("none");
        setAccessToken(null);
        setStudySessionMode(false);
        setUser(null);
      } finally {
        if (authEpochRef.current === epoch) {
          bootstrapInFlightRef.current = false;
          setLoading(false);
        }
      }
    })();
  }, [pathname, startStudySession]);

  const register = async (email: string, password: string) => {
    return api.register(email, password);
  };

  const handleAuthResult = async (
    result: TokenPair | AccessTokenResponse | MfaRequiredResponse
  ): Promise<{ mfaRequired: boolean }> => {
    if (isMfaRequired(result)) {
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(MFA_PENDING_KEY, result.mfa_pending_token);
      }
      return { mfaRequired: true };
    }
    bootstrappedRef.current = true;
    authEpochRef.current += 1;
    clearWorkspaceCache();
    writeSessionHint("user");
    setIsLoggingOut(false);
    setSessionExpiredRedirect(null);
    setStudySessionMode(false);
    setAccessToken(result.access_token);
    await refreshUser();
    setLoading(false);
    return { mfaRequired: false };
  };

  const login = async (email: string, password: string) => {
    const result = await api.login(email, password);
    return handleAuthResult(result);
  };

  const loginWithGoogle = async (idToken: string) => {
    const result = await api.googleAuth(idToken);
    return handleAuthResult(result);
  };

  const completeMfaLogin = async (pendingToken: string, code: string) => {
    const tokens = await api.mfaLogin(pendingToken, code);
    bootstrappedRef.current = true;
    authEpochRef.current += 1;
    clearWorkspaceCache();
    writeSessionHint("user");
    setIsLoggingOut(false);
    setSessionExpiredRedirect(null);
    setStudySessionMode(false);
    setAccessToken(tokens.access_token);
    await refreshUser();
    setLoading(false);
  };

  const logout = async () => {
    bootstrappedRef.current = true;
    authEpochRef.current += 1;
    writeSessionHint("none");
    setSessionExpiredRedirect(null);
    setIsLoggingOut(true);
    if (userRef.current?.is_study_guest) {
      await api.logoutStudySession();
    } else {
      await api.logout();
    }
    clearWorkspaceCache();
    setAccessToken(null);
    setStudySessionMode(false);
    setUser(null);
    setLoading(false);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isLoggingOut,
        studyError,
        sessionExpiredRedirect,
        startStudySession,
        register,
        login,
        loginWithGoogle,
        completeMfaLogin,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
};
