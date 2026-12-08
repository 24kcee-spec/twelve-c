"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Dropdown, DropdownItem, DropdownLabel, Logo } from "@/components/ui";
import { NavigationDrawer, NavigationMenuButton } from "@/components/NavigationDrawer";
import { useAuth } from "@/lib/auth-context";
import { isRouteActive } from "@/lib/navigation";

const LEGAL_LINKS = [
  { href: "/legal/disclaimer", label: "Disclaimer" },
  { href: "/legal/privacy-policy", label: "Privacy Policy" },
  { href: "/legal/terms-of-service", label: "Terms of Service" },
];

function desktopNavClass(active: boolean) {
  return `inline-flex h-16 items-center whitespace-nowrap border-b-2 px-1 text-sm font-medium transition-colors duration-150 ${
    active
      ? "border-seal text-ink"
      : "border-transparent text-ink-soft hover:border-line hover:text-ink"
  }`;
}

/**
 * Shared top navigation for public pages (landing, documentation, tax guide,
 * and legal documents). Mirrors the three-zone bank header contract and keeps
 * a dedicated Menu navigation button accessible on every viewport.
 */
export function PublicHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  async function onLogout() {
    const wasStudyGuest = user?.is_study_guest === true;
    await logout();
    router.push(wasStudyGuest ? "/" : "/login");
  }

  const legalActive = LEGAL_LINKS.some((item) => isRouteActive(pathname, item.href));

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur">
        <div className="h-[3px] bg-gradient-to-r from-seal via-[#9EC494] to-seal" />
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:gap-8">
          <Link
            href={user ? "/dashboard" : "/"}
            aria-label={user ? "Twelve C dashboard" : "Twelve C home"}
            className="shrink-0 whitespace-nowrap"
          >
            <Logo />
          </Link>

          <nav aria-label="Main navigation" className="hidden items-center gap-6 lg:flex">
            <Link
              href="/tutorial"
              aria-current={isRouteActive(pathname, "/tutorial") ? "page" : undefined}
              className={desktopNavClass(isRouteActive(pathname, "/tutorial"))}
            >
              How it works
            </Link>
            <Link
              href="/learn"
              aria-current={isRouteActive(pathname, "/learn") ? "page" : undefined}
              className={desktopNavClass(isRouteActive(pathname, "/learn"))}
            >
              Know your taxes
            </Link>
            {user ? (
              <Link
                href="/dashboard"
                aria-current={isRouteActive(pathname, "/dashboard") ? "page" : undefined}
                className={desktopNavClass(isRouteActive(pathname, "/dashboard"))}
              >
                Dashboard
              </Link>
            ) : (
              <Link
                href="/study"
                aria-current={isRouteActive(pathname, "/study") ? "page" : undefined}
                className="inline-flex h-16 items-center whitespace-nowrap border-b-2 border-transparent px-1 text-sm font-semibold text-usd transition-colors duration-150 hover:border-usd"
              >
                Research study access
              </Link>
            )}
            <Dropdown
              align="left"
              ariaLabel="Legal documents"
              trigger={({ open }) => (
                <span
                  className={`inline-flex h-16 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 text-sm font-medium transition-colors duration-150 ${
                    legalActive || open
                      ? "border-seal text-ink"
                      : "border-transparent text-ink-soft hover:border-line hover:text-ink"
                  }`}
                >
                  <span>Legal</span>
                  <ChevronDown open={open} />
                </span>
              )}
            >
              <DropdownLabel>Governance &amp; compliance</DropdownLabel>
              {LEGAL_LINKS.map((item) => (
                <DropdownItem
                  key={item.href}
                  href={item.href}
                  active={isRouteActive(pathname, item.href)}
                >
                  {item.label}
                </DropdownItem>
              ))}
            </Dropdown>
          </nav>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {user ? (
              <Link
                href="/dashboard"
                className="inline-flex h-10 items-center whitespace-nowrap rounded-md bg-ink px-3.5 text-sm font-semibold text-paper transition hover:bg-seal hover:text-paper"
              >
                <span className="hidden sm:inline">Back to dashboard</span>
                <span className="sm:hidden">Dashboard</span>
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
                  className="inline-flex h-10 items-center whitespace-nowrap rounded-md bg-ink px-3.5 text-sm font-semibold text-paper transition hover:bg-seal hover:text-paper"
                >
                  Get started
                </Link>
              </>
            )}

            <NavigationMenuButton
              buttonRef={menuButtonRef}
              open={drawerOpen}
              controlsId="public-navigation-drawer"
              onClick={() => setDrawerOpen((o) => !o)}
            />
          </div>
        </div>
      </header>

      <NavigationDrawer
        id="public-navigation-drawer"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        returnFocusRef={menuButtonRef}
        pathname={pathname}
        user={user}
        onLogout={user ? onLogout : undefined}
        showAccountControls
      />
    </>
  );
}
