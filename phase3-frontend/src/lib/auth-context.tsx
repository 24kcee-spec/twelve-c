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
import { api, hasAccessToken, setAccessToken, setStudySessionMode } from "./api";
import { getStudyErrorMessage, resolveAuthEffectAction } from "./authSession";
import { AccessTokenResponse, MfaRequiredResponse, TokenPair, UserOut } from "./types";

const MFA_PENDING_KEY = "twelvec_mfa_pending";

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
  startStudySession: () => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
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
      setIsLoggingOut(false);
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
      setLoading(true);
      setStudyError(null);
      try {
        let tokens: AccessTokenResponse;
        let isStudyGuest = false;
        try {
          tokens = await api.refreshStudySession();
          isStudyGuest = true;
        } catch {
          tokens = await api.refresh();
        }

        if (authEpochRef.current !== epoch) return;
        setStudySessionMode(isStudyGuest);
        setAccessToken(tokens.access_token);
        const me = await api.me();
        if (authEpochRef.current === epoch) {
          setUser(me);
        }
      } catch {
        if (authEpochRef.current !== epoch) return;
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
    await api.register(email, password);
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
    setIsLoggingOut(false);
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
    setIsLoggingOut(false);
    setStudySessionMode(false);
    setAccessToken(tokens.access_token);
    await refreshUser();
    setLoading(false);
  };

  const logout = async () => {
    bootstrappedRef.current = true;
    authEpochRef.current += 1;
    setIsLoggingOut(true);
    if (userRef.current?.is_study_guest) {
      await api.logoutStudySession();
    } else {
      await api.logout();
    }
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
