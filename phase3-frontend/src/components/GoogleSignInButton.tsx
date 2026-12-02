"use client";

import React, { useEffect, useRef } from "react";
import { useTheme } from "@/lib/theme-context";

interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
}

interface GoogleIdConfiguration {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void;
}

interface GoogleButtonOptions {
  theme?: "outline" | "filled_blue" | "filled_black";
  size?: "large" | "medium" | "small";
  text?: "signin_with" | "signup_with" | "continue_with" | "signin";
  width?: string | number;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: GoogleIdConfiguration) => void;
          renderButton: (parent: HTMLElement, options: GoogleButtonOptions) => void;
        };
      };
    };
  }
}

interface GoogleSignInButtonProps {
  onSuccess?: (credential: string) => void;
  onError?: (error: Error) => void;
  text?: "signin_with" | "signup_with" | "continue_with" | "signin";
}

export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  onSuccess,
  onError,
  text = "continue_with",
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  onSuccessRef.current = onSuccess;
  onErrorRef.current = onError;

  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    if (!clientId || !containerRef.current) return;

    let cancelled = false;

    const handleCredential = (response: GoogleCredentialResponse) => {
      if (response?.credential) {
        onSuccessRef.current?.(response.credential);
      } else {
        onErrorRef.current?.(new Error("No credential returned from Google Sign-In"));
      }
    };

    function tryInit() {
      if (
        cancelled ||
        !window.google?.accounts?.id ||
        !containerRef.current ||
        !clientId
      ) {
        return false;
      }

      try {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: handleCredential,
        });

        const width = Math.min(
          400,
          Math.max(240, Math.floor(containerRef.current.clientWidth || 320))
        );
        containerRef.current.innerHTML = "";
        window.google.accounts.id.renderButton(containerRef.current, {
          theme: resolvedTheme === "dark" ? "filled_black" : "outline",
          size: "large",
          text,
          width,
        });
      } catch (err) {
        onErrorRef.current?.(
          err instanceof Error ? err : new Error("Failed to render Google Sign-In button")
        );
      }

      return true;
    }

    if (!tryInit()) {
      const interval = setInterval(() => {
        if (tryInit()) {
          clearInterval(interval);
        }
      }, 300);

      return () => {
        cancelled = true;
        clearInterval(interval);
      };
    }

    return () => {
      cancelled = true;
    };
  }, [clientId, text, resolvedTheme]);

  if (!clientId) {
    return (
      <div className="rounded border border-zig/40 bg-zig-soft p-2 text-center text-xs text-zig">
        Google Sign-In disabled (NEXT_PUBLIC_GOOGLE_CLIENT_ID missing).
      </div>
    );
  }

  return <div ref={containerRef} className="w-full min-h-[40px] flex justify-center" />;
};

export default GoogleSignInButton;