"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Logo } from "@/components/ui";
import { PlatformMenu } from "@/components/PlatformMenu";
import { useAuth } from "@/lib/auth-context";

/**
 * Minimal bank-tier header for public pages: Brand on the left,
 * primary session action + initials/menu dropdown on the right.
 */
export function PublicHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();

  async function onLogout() {
    const wasStudyGuest = user?.is_study_guest === true;
    await logout();
    router.push(wasStudyGuest ? "/" : "/login");
  }

  return (
    <header className="sticky top-0 z-50 border-b border-line bg-surface/95 backdrop-blur">
      <div className="h-[3px] bg-gradient-to-r from-seal via-[#9EC494] to-seal" />
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link
          href={user ? "/dashboard" : "/"}
          aria-label={user ? "Twelve C dashboard" : "Twelve C home"}
          className="shrink-0 whitespace-nowrap"
        >
          <Logo />
        </Link>

        <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
          {user ? (
            <Link
              href="/dashboard"
              className="inline-flex h-10 items-center whitespace-nowrap rounded-md bg-ink px-4 text-sm font-semibold text-paper transition hover:bg-seal hover:text-paper"
            >
              Dashboard
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="hidden h-10 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium text-ink-soft transition hover:bg-paper hover:text-ink sm:inline-flex"
              >
                Log in
              </Link>
              <Link
                href="/register"
                className="inline-flex h-10 items-center whitespace-nowrap rounded-md bg-ink px-4 text-sm font-semibold text-paper transition hover:bg-seal hover:text-paper"
              >
                Get started
              </Link>
            </>
          )}

          <PlatformMenu
            pathname={pathname}
            user={user}
            onLogout={user ? onLogout : undefined}
          />
        </div>
      </div>
    </header>
  );
}
