"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { Logo } from "@/components/ui";

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { user, loading, isLoggingOut, sessionExpiredRedirect } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user && !isLoggingOut) {
      router.replace(sessionExpiredRedirect ?? "/login");
    }
  }, [loading, user, isLoggingOut, sessionExpiredRedirect, router]);

  if (loading || !user) {
    return (
      <div className="min-h-screen bg-paper" aria-busy="true" aria-label="Loading workspace">
        <header className="border-b border-line bg-surface/95">
          <div className="h-[3px] bg-gradient-to-r from-seal via-[#9EC494] to-seal" />
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
            <Logo />
            <div className="flex items-center gap-2.5">
              <div className="h-10 w-24 animate-pulse rounded-md border border-line bg-paper/70" />
              <div className="h-10 w-10 animate-pulse rounded-full bg-paper" />
            </div>
          </div>
        </header>
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-12">
          <div className="h-9 w-48 animate-pulse rounded bg-surface" />
          <div className="mt-2 h-4 w-72 animate-pulse rounded bg-surface" />
          <div className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="bg-surface px-5 py-4">
                <div className="h-3 w-20 animate-pulse rounded bg-paper" />
                <div className="mt-2.5 h-6 w-24 animate-pulse rounded bg-paper" />
                <div className="mt-2 h-3 w-28 animate-pulse rounded bg-paper" />
              </div>
            ))}
          </div>
          <div className="mt-8 overflow-hidden rounded-xl border border-line bg-surface">
            {[0, 1, 2].map((i) => (
              <div key={i} className="border-b border-line px-6 py-4 last:border-b-0">
                <div className="h-4 w-44 animate-pulse rounded bg-paper" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
