"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth-context";

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { user, loading, isLoggingOut } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user && !isLoggingOut) {
      router.replace("/login");
    }
  }, [loading, user, isLoggingOut, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper">
        <span className="font-mono text-sm text-ink-faint">Loading…</span>
      </div>
    );
  }

  return <>{children}</>;
}
