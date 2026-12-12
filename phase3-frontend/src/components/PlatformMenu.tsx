"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "@/components/ui";
import { Theme, useTheme } from "@/lib/theme-context";
import { Business, UserOut } from "@/lib/types";
import { getPlatformMenuSections, isPlatformMenuItemActive } from "@/lib/platformMenu";

function MenuAppearanceToggle() {
  const { theme, setTheme } = useTheme();
  const options: { value: Theme; label: string }[] = [
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
    { value: "system", label: "Auto" },
  ];

  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-medium text-ink-faint">Theme</span>
      <div
        role="group"
        aria-label="Color appearance"
        className="inline-flex items-center gap-0.5 rounded-md border border-line bg-surface p-0.5"
      >
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            aria-pressed={theme === opt.value}
            onClick={() => setTheme(opt.value)}
            className={`rounded px-2 py-1 text-xs font-medium transition duration-150 ${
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

export function PlatformMenu({
  pathname,
  user,
  businesses,
  currentBusinessId,
  onLogout,
  showFooterAuth = false,
}: {
  pathname: string | null;
  user: UserOut | null;
  businesses?: Business[] | null;
  currentBusinessId?: string | null;
  onLogout?: () => void;
  showFooterAuth?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const isStudyGuest = user?.is_study_guest === true;
  const currentBusiness = businesses?.find((b) => b.id === currentBusinessId) ?? null;

  const { capabilities, guides, legal } = getPlatformMenuSections({
    isSignedIn: Boolean(user),
    isStudyGuest,
    currentBusinessId,
    currentBusinessName: currentBusiness?.name ?? null,
  });

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(e: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function closeMenu() {
    setOpen(false);
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Features and guides"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-sm font-medium transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-seal/40 ${
          open
            ? "border-seal bg-seal-soft text-ink"
            : "border-line bg-paper/60 text-ink hover:border-ink/30 hover:bg-surface-2"
        }`}
      >
        <span>
          Features<span className="hidden sm:inline"> &amp; guides</span>
        </span>
        <ChevronDown open={open} />
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="Close features menu"
            onClick={closeMenu}
            className="fixed inset-0 top-16 z-40 bg-ink/25 backdrop-blur-[1px] sm:hidden"
          />

          <div
            id={panelId}
            role="region"
            aria-label="Twelve C features and navigation"
            className="fade-in-up fixed inset-x-3 top-[4.5rem] z-50 max-h-[calc(100dvh-5.5rem)] overflow-y-auto rounded-xl border border-line bg-surface shadow-card-raised sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-2.5 sm:max-h-[82vh] sm:w-[min(calc(100vw-2rem),44rem)]"
          >
            {businesses && businesses.length > 0 && (
              <div className="border-b border-line bg-paper/50 px-4 py-3 sm:hidden">
                <p className="mb-2 text-xs font-semibold text-ink-faint">
                  Switch business
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {businesses.map((business) => {
                    const active = business.id === currentBusinessId;
                    return (
                      <Link
                        key={business.id}
                        href={`/dashboard/${business.id}`}
                        onClick={closeMenu}
                        className={`max-w-full truncate rounded-md border px-2.5 py-1.5 text-xs font-medium transition duration-150 ${
                          active
                            ? "border-seal bg-seal-soft text-ink"
                            : "border-line bg-surface text-ink-soft hover:text-ink"
                        }`}
                      >
                        {business.name}
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12">
              <div className="p-4 md:col-span-7">
                <p className="px-2.5 pb-2 text-xs font-semibold text-ink-faint">
                  Workspace &amp; capabilities
                </p>
                <div className="space-y-0.5">
                  {capabilities.map((item) => {
                    const active = isPlatformMenuItemActive(pathname, item.href);
                    return (
                      <Link
                        key={item.id}
                        href={item.href}
                        onClick={closeMenu}
                        aria-current={active ? "page" : undefined}
                        className={`group flex items-center justify-between gap-3 rounded-lg px-2.5 py-2.5 transition duration-150 ${
                          active
                            ? "bg-seal-soft text-ink"
                            : "text-ink hover:bg-surface-2"
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-ink">
                            {item.label}
                          </span>
                          <span className="mt-0.5 block text-xs leading-snug text-ink-soft">
                            {item.description}
                          </span>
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
                          <path
                            d="M6 3.5 10.5 8 6 12.5"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </Link>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-line bg-paper/45 p-4 md:col-span-5 md:border-l md:border-t-0">
                <p className="px-2.5 pb-2 text-xs font-semibold text-ink-faint">
                  Guides &amp; tax rules
                </p>
                <div className="space-y-0.5">
                  {guides.map((item) => {
                    const active = isPlatformMenuItemActive(pathname, item.href);
                    return (
                      <Link
                        key={item.id}
                        href={item.href}
                        onClick={closeMenu}
                        aria-current={active ? "page" : undefined}
                        className={`block rounded-lg px-2.5 py-2 transition duration-150 ${
                          active
                            ? "bg-seal-soft text-ink"
                            : "text-ink hover:bg-surface"
                        }`}
                      >
                        <span className="block text-sm font-medium text-ink">
                          {item.label}
                        </span>
                        <span className="mt-0.5 block text-xs leading-snug text-ink-faint">
                          {item.description}
                        </span>
                      </Link>
                    );
                  })}
                </div>

                <div className="my-3 border-t border-line" />

                <p className="px-2.5 pb-1.5 text-xs font-semibold text-ink-faint">
                  Governance &amp; legal
                </p>
                <div className="space-y-0.5">
                  {legal.map((item) => {
                    const active = isPlatformMenuItemActive(pathname, item.href);
                    return (
                      <Link
                        key={item.id}
                        href={item.href}
                        onClick={closeMenu}
                        aria-current={active ? "page" : undefined}
                        className={`block rounded-md px-2.5 py-1.5 text-sm transition duration-150 ${
                          active
                            ? "bg-seal-soft font-semibold text-ink"
                            : "text-ink-soft hover:bg-surface hover:text-ink"
                        }`}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2/70 px-4 py-2.5">
              <MenuAppearanceToggle />

              {showFooterAuth && (
                <div className="flex items-center gap-3 text-xs font-medium">
                  {user ? (
                    <>
                      {!isStudyGuest && (
                        <Link
                          href="/account"
                          onClick={closeMenu}
                          className="text-ink-soft transition hover:text-ink"
                        >
                          Account &amp; security
                        </Link>
                      )}
                      {onLogout && (
                        <button
                          type="button"
                          onClick={() => {
                            closeMenu();
                            onLogout();
                          }}
                          className="text-danger transition hover:underline"
                        >
                          {isStudyGuest ? "End study session" : "Log out"}
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <Link
                        href="/login"
                        onClick={closeMenu}
                        className="text-ink-soft transition hover:text-ink"
                      >
                        Log in
                      </Link>
                      <Link
                        href="/register"
                        onClick={closeMenu}
                        className="font-semibold text-usd transition hover:underline"
                      >
                        Get started
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
