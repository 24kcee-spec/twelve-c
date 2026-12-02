"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Logo } from "@/components/ui";
import { useTheme, Theme } from "@/lib/theme-context";
import {
  BusinessView,
  getBusinessViewHref,
  isRouteActive,
} from "@/lib/navigation";
import { Business, UserOut } from "@/lib/types";
import { SearchIcon } from "@/components/CommandPalette";

function initialsFromEmail(email: string): string {
  const name = email.split("@")[0] ?? email;
  return name.slice(0, 2).toUpperCase();
}

function initialsFromName(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?"
  );
}

export function NavigationMenuButton({
  open,
  controlsId,
  onClick,
  buttonRef,
  className = "",
}: {
  open: boolean;
  controlsId: string;
  onClick: () => void;
  buttonRef?: React.RefObject<HTMLButtonElement>;
  className?: string;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={open ? "Close navigation menu" : "Open navigation menu"}
      aria-expanded={open}
      aria-controls={controlsId}
      onClick={onClick}
      className={`inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border px-3 text-sm font-medium transition duration-150 ${
        open
          ? "border-seal bg-seal-soft text-ink"
          : "border-line bg-surface text-ink hover:border-ink/30 hover:bg-surface-2"
      } ${className}`}
    >
      <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true" className="shrink-0">
        {open ? (
          <path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        ) : (
          <>
            <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h9" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </>
        )}
      </svg>
      <span>Menu</span>
    </button>
  );
}

function DrawerSectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-3 pb-1.5 pt-2 text-xs font-semibold tracking-wide text-ink-faint">
      {children}
    </p>
  );
}

function DrawerNavLink({
  href,
  label,
  description,
  active = false,
  accent = false,
  onNavigate,
}: {
  href: string;
  label: string;
  description?: string;
  active?: boolean;
  accent?: boolean;
  onNavigate: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={`group flex items-center justify-between gap-3 rounded-md px-3 py-2.5 transition duration-150 ${
        active
          ? "bg-seal-soft text-ink"
          : accent
          ? "text-usd hover:bg-usd-soft"
          : "text-ink-soft hover:bg-surface-2 hover:text-ink"
      }`}
    >
      <span className="min-w-0">
        <span className={`block truncate text-sm ${active || accent ? "font-semibold" : "font-medium"}`}>
          {label}
        </span>
        {description && (
          <span className="mt-0.5 block truncate text-xs text-ink-faint">{description}</span>
        )}
      </span>
      <svg
        viewBox="0 0 16 16"
        width="14"
        height="14"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 ${
          active ? "text-seal" : "text-ink-faint"
        }`}
      >
        <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </Link>
  );
}

function DrawerThemeSelector() {
  const { theme, setTheme } = useTheme();
  const options: { value: Theme; label: string }[] = [
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
    { value: "system", label: "Auto" },
  ];

  return (
    <div className="px-3 py-2">
      <p className="mb-1.5 text-xs font-medium text-ink-faint">Appearance</p>
      <div className="grid grid-cols-3 gap-1 rounded-md border border-line bg-paper/70 p-1">
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => setTheme(opt.value)}
            className={`rounded px-2 py-1.5 text-xs font-medium transition duration-150 ${
              theme === opt.value
                ? "bg-seal text-paper"
                : "text-ink-soft hover:text-ink"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function NavigationDrawer({
  id,
  open,
  onClose,
  returnFocusRef,
  pathname,
  user,
  businesses,
  currentBusinessId,
  activeBusinessView,
  onLogout,
  onOpenSearch,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
  returnFocusRef?: React.RefObject<HTMLButtonElement>;
  pathname: string | null;
  user: UserOut | null;
  businesses?: Business[] | null;
  currentBusinessId?: string | null;
  activeBusinessView?: BusinessView;
  onLogout?: () => void;
  onOpenSearch?: () => void;
}) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const isStudyGuest = user?.is_study_guest === true;
  const currentBusiness = businesses?.find((b) => b.id === currentBusinessId) ?? null;

  useEffect(() => {
    if (!open) return;
    closeButtonRef.current?.focus();

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
        returnFocusRef?.current?.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose, returnFocusRef]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Navigation menu" id={id}>
      <button
        type="button"
        aria-label="Close navigation backdrop"
        onClick={() => {
          onClose();
          returnFocusRef?.current?.focus();
        }}
        className="fixed inset-0 bg-ink/40 backdrop-blur-[1px] transition-opacity duration-150"
      />

      <aside className="relative z-10 flex h-full w-full max-w-[360px] flex-col border-l border-line bg-surface shadow-card-raised">
        <div className="h-[3px] shrink-0 bg-gradient-to-r from-seal via-[#9EC494] to-seal" />

        <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-5">
          <Link href={user ? "/dashboard" : "/"} onClick={onClose} className="shrink-0">
            <Logo />
          </Link>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close navigation menu"
            onClick={() => {
              onClose();
              returnFocusRef?.current?.focus();
            }}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-line text-ink-soft transition hover:bg-surface-2 hover:text-ink"
          >
            <svg viewBox="0 0 20 20" width="17" height="17" fill="none" aria-hidden="true">
              <path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="scrollbar-thin flex-1 overflow-y-auto px-3 py-4">
          {user && (
            <div className="mb-4 flex items-center gap-3 rounded-md border border-line bg-paper/60 px-3.5 py-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-seal font-mono text-xs font-semibold text-paper">
                {isStudyGuest ? "ST" : initialsFromEmail(user.email)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink">
                  {isStudyGuest ? "Research study session" : user.email}
                </p>
                <p className="truncate text-xs text-ink-faint">
                  {isStudyGuest ? "Anonymous session · API connected" : "Authenticated workspace"}
                </p>
              </div>
            </div>
          )}

          {onOpenSearch && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSearch();
              }}
              className="mb-3 flex h-10 w-full items-center justify-between gap-2 rounded-md border border-line bg-paper/80 px-3 text-sm text-ink-soft transition duration-150 hover:border-seal hover:bg-seal-soft hover:text-ink"
            >
              <span className="flex items-center gap-2 font-medium">
                <SearchIcon size={15} />
                <span>Quick search</span>
              </span>
              <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink-faint">
                ⌘K
              </kbd>
            </button>
          )}

          {user ? (
            <div className="space-y-1">
              <DrawerSectionHeading>Workspace</DrawerSectionHeading>
              <DrawerNavLink
                href="/dashboard"
                label="All businesses"
                description="Portfolio overview & due dates"
                active={pathname === "/dashboard"}
                onNavigate={onClose}
              />
              <DrawerNavLink
                href="/integrations"
                label="Plugins & Integrations"
                description="Vercel, Render, Neon & TinyFish"
                active={isRouteActive(pathname, "/integrations")}
                onNavigate={onClose}
              />

              {currentBusinessId && (
                <div className="mt-2 border-t border-line pt-2">
                  <DrawerSectionHeading>
                    {currentBusiness?.name ?? "Current business"}
                  </DrawerSectionHeading>
                  <DrawerNavLink
                    href={getBusinessViewHref(currentBusinessId, "overview")}
                    label="Overview"
                    description="Quarterly schedule & payments"
                    active={Boolean(pathname === `/dashboard/${currentBusinessId}` && activeBusinessView === "overview")}
                    onNavigate={onClose}
                  />
                  <DrawerNavLink
                    href={getBusinessViewHref(currentBusinessId, "reconciliation")}
                    label="Reconciliation"
                    description="Confirmed vs estimated instalments"
                    active={activeBusinessView === "reconciliation"}
                    onNavigate={onClose}
                  />
                  <DrawerNavLink
                    href={getBusinessViewHref(currentBusinessId, "history")}
                    label="History"
                    description="Saved QPD runs by tax year"
                    active={activeBusinessView === "history"}
                    onNavigate={onClose}
                  />
                  <DrawerNavLink
                    href={`/dashboard/${currentBusinessId}/new`}
                    label="New QPD calculation"
                    description="Enter sales, deductions & assets"
                    active={Boolean(pathname?.endsWith("/new"))}
                    accent
                    onNavigate={onClose}
                  />
                </div>
              )}

              {businesses !== undefined && (
                <div className="mt-2 border-t border-line pt-2">
                  <DrawerSectionHeading>Switch business</DrawerSectionHeading>
                  {businesses === null && (
                    <p className="px-3 py-2 text-xs text-ink-faint">Loading businesses…</p>
                  )}
                  {businesses?.length === 0 && (
                    <p className="px-3 py-2 text-xs text-ink-faint">
                      No businesses yet. Add one on the dashboard.
                    </p>
                  )}
                  {businesses?.map((business) => {
                    const isCurrent = business.id === currentBusinessId;
                    return (
                      <Link
                        key={business.id}
                        href={`/dashboard/${business.id}`}
                        onClick={onClose}
                        aria-current={isCurrent ? "true" : undefined}
                        className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition duration-150 ${
                          isCurrent
                            ? "bg-usd-soft font-semibold text-usd"
                            : "text-ink-soft hover:bg-surface-2 hover:text-ink"
                        }`}
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-paper font-mono text-[11px] font-semibold text-ink">
                          {initialsFromName(business.name)}
                        </span>
                        <span className="truncate">{business.name}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              <DrawerSectionHeading>Get started</DrawerSectionHeading>
              <DrawerNavLink
                href="/"
                label="Home"
                description="Overview & cumulative QPD model"
                active={pathname === "/"}
                onNavigate={onClose}
              />
              <DrawerNavLink
                href="/study"
                label="Try without an account"
                description="Open full calculator immediately"
                active={isRouteActive(pathname, "/study")}
                accent
                onNavigate={onClose}
              />
              <DrawerNavLink
                href="/login"
                label="Log in"
                description="Access your saved businesses"
                active={isRouteActive(pathname, "/login")}
                onNavigate={onClose}
              />
              <DrawerNavLink
                href="/register"
                label="Create free account"
                description="Save calculations across tax years"
                active={isRouteActive(pathname, "/register")}
                onNavigate={onClose}
              />
            </div>
          )}

          <div className="mt-3 border-t border-line pt-2">
            <DrawerSectionHeading>Guides &amp; Reference</DrawerSectionHeading>
            <DrawerNavLink
              href="/tutorial"
              label="How Twelve C works"
              description="Calculation method, dates & worked example"
              active={isRouteActive(pathname, "/tutorial")}
              onNavigate={onClose}
            />
            <DrawerNavLink
              href="/learn"
              label="Know your taxes"
              description="Entity types, VAT threshold & ZIMRA rules"
              active={isRouteActive(pathname, "/learn")}
              onNavigate={onClose}
            />
          </div>

          <div className="mt-3 border-t border-line pt-2">
            <DrawerSectionHeading>Account &amp; Governance</DrawerSectionHeading>
            {user && !isStudyGuest && (
              <DrawerNavLink
                href="/account"
                label="Account & security"
                description="Two-factor authentication & credentials"
                active={isRouteActive(pathname, "/account")}
                onNavigate={onClose}
              />
            )}
            <DrawerThemeSelector />
            <DrawerNavLink
              href="/legal/disclaimer"
              label="Disclaimer"
              active={isRouteActive(pathname, "/legal/disclaimer")}
              onNavigate={onClose}
            />
            <DrawerNavLink
              href="/legal/privacy-policy"
              label="Privacy Policy"
              active={isRouteActive(pathname, "/legal/privacy-policy")}
              onNavigate={onClose}
            />
            <DrawerNavLink
              href="/legal/terms-of-service"
              label="Terms of Service"
              active={isRouteActive(pathname, "/legal/terms-of-service")}
              onNavigate={onClose}
            />
          </div>
        </div>

        {user && onLogout && (
          <div className="shrink-0 border-t border-line bg-paper/40 p-4">
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout();
              }}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-md border border-danger/35 bg-surface px-4 text-sm font-semibold text-danger transition hover:bg-danger-soft"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14 7V5.5A1.5 1.5 0 0 0 12.5 4h-6A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20h6a1.5 1.5 0 0 0 1.5-1.5V17" />
                <path d="M9 12h11M17 8.5 20.5 12 17 15.5" />
              </svg>
              {isStudyGuest ? "End research session" : "Log out"}
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
