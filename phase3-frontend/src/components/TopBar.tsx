"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { useTheme, Theme } from "@/lib/theme-context";
import { api } from "@/lib/api";
import { cacheKeys, readCache, subscribeCacheKey } from "@/lib/workspaceCache";
import {
  extractBusinessId,
  isDashboardArea,
  isRouteActive,
  normalizeBusinessView,
} from "@/lib/navigation";
import { Business } from "@/lib/types";
import {
  ChevronDown,
  Dropdown,
  DropdownDivider,
  DropdownItem,
  DropdownLabel,
  Logo,
} from "@/components/ui";
import { NavigationDrawer, NavigationMenuButton } from "@/components/NavigationDrawer";
import { CommandPalette, SearchIcon } from "@/components/CommandPalette";

function initials(email: string): string {
  const name = email.split("@")[0] ?? email;
  return name.slice(0, 2).toUpperCase();
}

function GearIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 13.5c.1-.5.1-1 0-1.5l1.6-1.2-1.6-2.8-1.9.6a6.9 6.9 0 0 0-1.3-.75L15.8 5h-3.2l-.4 2.15c-.47.18-.9.43-1.3.75l-1.9-.6-1.6 2.8 1.6 1.2c-.1.5-.1 1 0 1.5l-1.6 1.2 1.6 2.8 1.9-.6c.4.32.83.57 1.3.75L12.6 19h3.2l.4-2.15c.47-.18.9-.43 1.3-.75l1.9.6 1.6-2.8-1.6-1.2Z" />
    </svg>
  );
}

function HelpIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 0 1 4.9.8c0 1.7-2.4 1.7-2.4 3.4" />
      <circle cx="12" cy="16.5" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

function BookIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 5.5C4 4.7 4.7 4 5.5 4H12v16H5.5A1.5 1.5 0 0 1 4 18.5v-13Z" />
      <path d="M20 5.5c0-.8-.7-1.5-1.5-1.5H12v16h6.5a1.5 1.5 0 0 0 1.5-1.5v-13Z" />
    </svg>
  );
}

function PlugIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.5v2.4M12 19.1v2.4M4.6 4.6l1.7 1.7M17.7 17.7l1.7 1.7M2.5 12h2.4M19.1 12h2.4M4.6 19.4l1.7-1.7M17.7 6.3l1.7-1.7" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5Z" />
    </svg>
  );
}

function MonitorIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4.5" width="18" height="12" rx="1.5" />
      <path d="M8.5 20h7M12 16.5V20" />
    </svg>
  );
}

function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const options: { value: Theme; label: string; icon: JSX.Element }[] = [
    { value: "light", label: "Light", icon: <SunIcon /> },
    { value: "dark", label: "Dark", icon: <MoonIcon /> },
    { value: "system", label: "Auto", icon: <MonitorIcon /> },
  ];
  return (
    <div className="px-3 py-2">
      <span className="mb-1.5 block text-xs font-medium text-ink-faint">
        Appearance
      </span>
      <div className="flex gap-1 rounded-md border border-line bg-paper/60 p-1">
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setTheme(opt.value);
            }}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1.5 text-xs font-medium transition duration-150 ${
              theme === opt.value ? "bg-seal text-paper" : "text-ink-soft hover:text-ink"
            }`}
          >
            {opt.icon}
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function LegalIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v18" />
      <path d="M5 7h14" />
      <path d="M5 7 2.5 12a2.5 2.5 0 0 0 5 0Z" />
      <path d="M19 7l-2.5 5a2.5 2.5 0 0 0 5 0Z" />
      <path d="M8 21h8" />
    </svg>
  );
}

function LegalSubmenu() {
  const [expanded, setExpanded] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setExpanded((v) => !v);
        }}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-sm text-ink-soft transition hover:bg-paper hover:text-ink"
      >
        <span className="flex items-center gap-2.5">
          <LegalIcon />
          Legal
        </span>
        <ChevronDown open={expanded} />
      </button>
      {expanded && (
        <div className="border-t border-line bg-paper/60 py-1">
          <DropdownItem href="/legal/disclaimer">
            <span className="pl-6">Disclaimer</span>
          </DropdownItem>
          <DropdownItem href="/legal/privacy-policy">
            <span className="pl-6">Privacy Policy</span>
          </DropdownItem>
          <DropdownItem href="/legal/terms-of-service">
            <span className="pl-6">Terms of Service</span>
          </DropdownItem>
        </div>
      )}
    </div>
  );
}

function LogoutIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 7V5.5A1.5 1.5 0 0 0 12.5 4h-6A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20h6a1.5 1.5 0 0 0 1.5-1.5V17" />
      <path d="M9 12h11M17 8.5 20.5 12 17 15.5" />
    </svg>
  );
}

function desktopTopNavClass(active: boolean) {
  return `inline-flex h-16 items-center whitespace-nowrap border-b-2 px-1 text-sm font-medium transition-colors duration-150 ${
    active
      ? "border-seal text-ink"
      : "border-transparent text-ink-soft hover:border-line hover:text-ink"
  }`;
}

function TopBarInner() {
  const { user, logout } = useAuth();
  const isStudyGuest = user?.is_study_guest === true;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeBusinessView = normalizeBusinessView(searchParams.get("view"));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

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
    setDrawerOpen(false);
    setPaletteOpen(false);
  }, [pathname, searchParams]);

  return (
    <>
      <header className="sticky top-0 z-40 border-x-0 border-t-0 border-b border-line bg-surface/95 backdrop-blur">
        <div className="h-[3px] bg-gradient-to-r from-seal via-[#9EC494] to-seal" />
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex h-16 items-center justify-between gap-4 lg:gap-8">
            <div className="flex min-w-0 items-center gap-3">
              <Link href="/dashboard" aria-label="Twelve C dashboard" className="shrink-0 whitespace-nowrap">
                <Logo />
              </Link>
              <span aria-hidden="true" className="hidden h-5 w-px bg-line sm:block" />
              <div className="hidden min-w-0 sm:block">
                <Dropdown
                  align="left"
                  ariaLabel="Switch business"
                  trigger={({ open }) => (
                    <span
                      className={`flex h-9 max-w-[14rem] items-center gap-1.5 rounded-md border px-2.5 text-sm transition duration-150 ${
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

            <nav aria-label="Primary navigation" className="hidden items-center gap-6 lg:flex">
              <Link
                href="/dashboard"
                aria-current={pathname === "/dashboard" ? "page" : undefined}
                className={desktopTopNavClass(isDashboardArea(pathname))}
              >
                Dashboard
              </Link>
              <Link
                href="/tutorial"
                aria-current={isRouteActive(pathname, "/tutorial") ? "page" : undefined}
                className={desktopTopNavClass(isRouteActive(pathname, "/tutorial"))}
              >
                How it works
              </Link>
              <Link
                href="/learn"
                aria-current={isRouteActive(pathname, "/learn") ? "page" : undefined}
                className={desktopTopNavClass(isRouteActive(pathname, "/learn"))}
              >
                Tax guide
              </Link>
              <Link
                href="/integrations"
                aria-current={isRouteActive(pathname, "/integrations") ? "page" : undefined}
                className={desktopTopNavClass(isRouteActive(pathname, "/integrations"))}
              >
                Integrations
              </Link>
              {!isStudyGuest && (
                <Link
                  href="/account"
                  aria-current={isRouteActive(pathname, "/account") ? "page" : undefined}
                  className={desktopTopNavClass(isRouteActive(pathname, "/account"))}
                >
                  Account
                </Link>
              )}
            </nav>

            <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="Quick search (⌘K)"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-line bg-surface text-sm font-medium text-ink-soft transition duration-150 hover:border-ink/30 hover:bg-surface-2 hover:text-ink sm:w-auto sm:px-3"
              >
                <SearchIcon size={15} />
                <span className="hidden sm:inline">Search</span>
                <kbd className="hidden rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[11px] font-normal text-ink-faint md:inline-block">
                  ⌘K
                </kbd>
              </button>

              <NavigationMenuButton
                buttonRef={menuButtonRef}
                open={drawerOpen}
                controlsId="workspace-navigation-drawer"
                onClick={() => setDrawerOpen((o) => !o)}
              />

              <Dropdown
                align="right"
                ariaLabel="Account and preferences"
                trigger={() => (
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-seal font-mono text-xs font-semibold text-paper transition hover:opacity-90">
                    {isStudyGuest ? "ST" : user ? initials(user.email) : "?"}
                  </span>
                )}
              >
                {user && (
                  <div className="mb-1 flex items-center gap-3 bg-paper/50 px-3.5 py-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-seal font-mono text-xs font-semibold text-paper">
                      {isStudyGuest ? "ST" : initials(user.email)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">
                        {isStudyGuest ? "Anonymous research session" : user.email}
                      </p>
                      <p className="text-xs text-ink-faint">
                        {isStudyGuest ? "Entries saved to the Twelve C API" : "Signed in"}
                      </p>
                    </div>
                  </div>
                )}
                {!isStudyGuest && (
                  <DropdownItem href="/account">
                    <span className="flex items-center gap-2.5">
                      <GearIcon />
                      Account &amp; security
                    </span>
                  </DropdownItem>
                )}
                <DropdownItem href="/integrations">
                  <span className="flex items-center gap-2.5">
                    <PlugIcon />
                    Plugins &amp; Integrations
                  </span>
                </DropdownItem>
                <DropdownItem href="/tutorial">
                  <span className="flex items-center gap-2.5">
                    <HelpIcon />
                    How Twelve C works
                  </span>
                </DropdownItem>
                <DropdownItem href="/learn">
                  <span className="flex items-center gap-2.5">
                    <BookIcon />
                    Know your taxes
                  </span>
                </DropdownItem>
                <ThemeToggle />
                <DropdownDivider />
                <LegalSubmenu />
                <DropdownDivider />
                <DropdownItem onClick={onLogout} danger>
                  <span className="flex items-center gap-2.5">
                    <LogoutIcon />
                    {isStudyGuest ? "End research session" : "Log out"}
                  </span>
                </DropdownItem>
              </Dropdown>
            </div>
          </div>
        </div>

        {isStudyGuest && (
          <div className="border-t border-line bg-seal-soft px-4 py-1.5 sm:px-6">
            <div className="mx-auto max-w-7xl text-[11px] leading-snug text-ink-soft sm:text-xs">
              <span className="font-semibold text-ink">Research study session.</span>{" "}
              No account is required. Entries are saved through the API — use only fictional study data.
            </div>
          </div>
        )}
      </header>

      <NavigationDrawer
        id="workspace-navigation-drawer"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        returnFocusRef={menuButtonRef}
        pathname={pathname}
        user={user}
        businesses={businesses}
        currentBusinessId={currentBusinessId}
        activeBusinessView={activeBusinessView}
        onLogout={onLogout}
        onOpenSearch={() => setPaletteOpen(true)}
      />

      <CommandPalette
        open={paletteOpen}
        onOpen={() => {
          setDrawerOpen(false);
          setPaletteOpen(true);
        }}
        onClose={() => setPaletteOpen(false)}
        businesses={businesses}
        currentBusiness={currentBusiness}
        isStudyGuest={isStudyGuest}
        disabledShortcuts={drawerOpen}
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
