"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import { cacheKeys, readCache, subscribeCacheKey } from "@/lib/workspaceCache";
import { extractBusinessId } from "@/lib/navigation";
import { Business } from "@/lib/types";
import {
  ChevronDown,
  Dropdown,
  DropdownDivider,
  DropdownItem,
  DropdownLabel,
  Logo,
} from "@/components/ui";
import { PlatformMenu } from "@/components/PlatformMenu";
import { CommandPalette, SearchIcon } from "@/components/CommandPalette";
import { StudyGuideHelper } from "@/components/StudyGuideHelper";

function TopBarInner() {
  const { user, logout } = useAuth();
  const isStudyGuest = user?.is_study_guest === true;
  const router = useRouter();
  const pathname = usePathname();
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [businesses, setBusinesses] = useState<Business[] | null>(
    () => api.peekBusinesses() ?? null
  );

  useEffect(() => {
    const syncFromCache = () => {
      const cached = readCache<Business[]>(cacheKeys.businesses());
      if (cached !== undefined) setBusinesses(cached);
    };
    const unsubscribe = subscribeCacheKey("businesses", syncFromCache);

    if (!user) {
      setBusinesses(null);
      return unsubscribe;
    }

    let cancelled = false;
    const cached = api.peekBusinesses();
    if (cached) setBusinesses(cached);

    api
      .listBusinesses()
      .then((data) => {
        if (!cancelled) setBusinesses(data);
      })
      .catch(() => {
        if (!cancelled && !cached) setBusinesses([]);
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [user]);

  const currentBusinessId = extractBusinessId(pathname);
  const currentBusiness = businesses?.find((b) => b.id === currentBusinessId) ?? null;

  async function onLogout() {
    const wasStudyGuest = user?.is_study_guest === true;
    await logout();
    router.push(wasStudyGuest ? "/" : "/login");
  }

  useEffect(() => {
    setPaletteOpen(false);
  }, [pathname]);

  return (
    <>
      <header className="sticky top-0 z-50 border-x-0 border-t-0 border-b border-line bg-surface/95 backdrop-blur">
        <div className="h-[3px] bg-gradient-to-r from-seal via-[#9EC494] to-seal" />
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex h-16 items-center justify-between gap-3 sm:gap-6">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <Link href="/dashboard" aria-label="Twelve C dashboard" className="shrink-0 whitespace-nowrap">
                <Logo />
              </Link>
              <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-line sm:block" />
              <div className="hidden min-w-0 sm:block">
                <Dropdown
                  align="left"
                  ariaLabel="Switch business"
                  trigger={({ open }) => (
                    <span
                      className={`flex h-10 max-w-[14rem] items-center gap-1.5 rounded-md border px-2.5 text-sm transition duration-150 ${
                        open
                          ? "border-seal bg-paper/70 text-ink"
                          : "border-transparent text-ink-soft hover:border-line hover:bg-paper/50 hover:text-ink"
                      }`}
                    >
                      <span className="max-w-[10.5rem] truncate font-medium">
                        {currentBusiness
                          ? currentBusiness.name
                          : currentBusinessId
                          ? "Business"
                          : "All businesses"}
                      </span>
                      <ChevronDown open={open} />
                    </span>
                  )}
                >
                  <DropdownLabel>Your businesses</DropdownLabel>
                  {businesses === null && (
                    <div className="px-3 py-2 text-xs text-ink-faint">Loading businesses…</div>
                  )}
                  {businesses?.length === 0 && (
                    <div className="px-3 py-2 text-xs text-ink-faint">
                      No businesses yet. Add one from the dashboard.
                    </div>
                  )}
                  {businesses?.map((business) => (
                    <DropdownItem
                      key={business.id}
                      href={`/dashboard/${business.id}`}
                      active={business.id === currentBusinessId}
                    >
                      {business.name}
                    </DropdownItem>
                  ))}
                  <DropdownDivider />
                  <DropdownItem href="/dashboard">All businesses</DropdownItem>
                </Dropdown>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="Quick search (Ctrl or Command + K)"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-line bg-surface text-sm font-medium text-ink-soft transition duration-150 hover:border-ink/30 hover:bg-surface-2 hover:text-ink sm:w-auto sm:px-3"
              >
                <SearchIcon size={15} />
                <span className="hidden sm:inline">Search</span>
                <kbd className="hidden rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[11px] font-normal text-ink-faint md:inline-block">
                  Ctrl/⌘ K
                </kbd>
              </button>

              <PlatformMenu
                pathname={pathname}
                user={user}
                businesses={businesses}
                currentBusinessId={currentBusinessId}
                onLogout={onLogout}
              />
            </div>
          </div>
        </div>

        {isStudyGuest && (
          <div className="relative border-t border-line bg-seal-soft px-4 py-1.5 sm:px-6">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-[11px] leading-snug text-ink-soft sm:text-xs">
              <span>
                <span className="font-semibold text-ink">Research study session.</span>{" "}
                No account is required. Entries are saved through the API — use only fictional study data.
              </span>
              <StudyGuideHelper />
            </div>
          </div>
        )}
      </header>

      <CommandPalette
        open={paletteOpen}
        onOpen={() => setPaletteOpen(true)}
        onClose={() => setPaletteOpen(false)}
        businesses={businesses}
        currentBusiness={currentBusiness}
        isStudyGuest={isStudyGuest}
      />
    </>
  );
}

export function TopBar() {
  return (
    <Suspense
      fallback={
        <header className="sticky top-0 z-40 border-b border-line bg-surface/95">
          <div className="h-[3px] bg-gradient-to-r from-seal via-[#9EC494] to-seal" />
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
            <Logo />
          </div>
        </header>
      }
    >
      <TopBarInner />
    </Suspense>
  );
}
