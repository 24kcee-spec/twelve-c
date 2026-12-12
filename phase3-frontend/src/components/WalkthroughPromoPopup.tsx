"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const DISMISS_KEY = "twelve-c-walkthrough-promo-dismissed";
const HIDDEN_ROUTES = [
  "/tutorial",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
];

export function WalkthroughPromoPopup() {
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const isSuppressedRoute = HIDDEN_ROUTES.some((route) =>
    pathname?.startsWith(route),
  );

  useEffect(() => {
    if (isSuppressedRoute) {
      setVisible(false);
      return;
    }

    try {
      if (window.sessionStorage.getItem(DISMISS_KEY) === "1") {
        return;
      }
    } catch {
      // Ignore storage failures in restricted contexts
    }

    const timer = window.setTimeout(() => {
      setVisible(true);
    }, 900);

    return () => window.clearTimeout(timer);
  }, [isSuppressedRoute]);

  useEffect(() => {
    if (!modalOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setModalOpen(false);
      }
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [modalOpen]);

  function dismiss() {
    setVisible(false);
    setModalOpen(false);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Ignore storage failures
    }
  }

  if (isSuppressedRoute || (!visible && !modalOpen)) {
    return null;
  }

  return (
    <>
      {visible && (
        <aside
          aria-label="Twelve C video walkthrough prompt"
          className="fade-in-up fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] max-w-[348px] overflow-hidden rounded-lg border border-[#355A3B]/80 bg-[#14261C] text-[#FAF7F2] shadow-hero sm:bottom-6 sm:right-6"
        >
          <div className="h-[3px] bg-gradient-to-r from-[#10B981] via-[#6EE7B7] to-[#355A3B]" />

          {/* Mobile compact bar (respects small screen space cleanly) */}
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 sm:hidden">
            <Link
              href="/tutorial#walkthrough"
              onClick={dismiss}
              className="flex min-w-0 flex-1 items-center gap-2.5"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#10B981] text-[#14261C]">
                <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true">
                  <path d="M4.5 3.2v9.6a.6.6 0 0 0 .92.51l7.7-4.8a.6.6 0 0 0 0-1.02l-7.7-4.8a.6.6 0 0 0-.92.51Z" />
                </svg>
              </span>
              <span className="min-w-0">
                <span className="block truncate font-display text-sm text-[#FAF7F2]">
                  Watch how Twelve C works
                </span>
                <span className="block truncate text-[11px] text-[#B7E76E]">
                  3-min walkthrough · Tasks 1–8
                </span>
              </span>
            </Link>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Dismiss video prompt"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[#FAF7F2]/70 transition hover:bg-white/10 hover:text-white"
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
                <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          {/* Desktop editorial promo spotlight */}
          <div className="hidden p-4 sm:block">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#6EE7B7]">
                3-min video guide · Steps 1–8
              </span>
              <button
                type="button"
                onClick={dismiss}
                aria-label="Dismiss walkthrough prompt"
                className="-mr-1 inline-flex h-8 w-8 items-center justify-center rounded-md text-[#FAF7F2]/70 transition hover:bg-white/10 hover:text-white"
              >
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
                  <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setModalOpen(true)}
              aria-label="Preview Twelve C walkthrough video"
              className="group relative mt-2.5 block aspect-video w-full overflow-hidden rounded border border-white/15 bg-[#0D1A13] text-left"
            >
              <img
                src="/videos/twelve-c-walkthrough-poster.jpg"
                alt="Preview of the Twelve C practical walkthrough"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0D1A13]/85 via-[#0D1A13]/20 to-transparent" />
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#10B981] text-[#0D1A13] shadow-lg transition duration-200 group-hover:scale-110 group-hover:bg-[#6EE7B7]">
                  <svg
                    viewBox="0 0 24 24"
                    width="20"
                    height="20"
                    fill="currentColor"
                    aria-hidden="true"
                    className="ml-0.5"
                  >
                    <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.86-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" />
                  </svg>
                </span>
              </span>
              <span className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between text-[11px] font-medium text-[#FAF7F2]/90">
                <span>Play quick preview</span>
                <span className="font-mono tabular-nums text-[#FDE68A]">03:00</span>
              </span>
            </button>

            <h3 className="mt-3 font-display text-lg leading-snug text-[#FAF7F2]">
              Watch how Twelve C works
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[#FAF7F2]/75">
              Follow a full 2026 QPD calculation, 50% currency rule, working papers,
              and ledger payment entry step by step.
            </p>

            <div className="mt-3.5 flex items-center justify-between gap-2">
              <Link
                href="/tutorial#walkthrough"
                onClick={dismiss}
                className="inline-flex h-10 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded bg-[#10B981] px-4 text-sm font-semibold text-[#0D1A13] transition duration-150 hover:bg-[#6EE7B7]"
              >
                <span>Open tutorial video</span>
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
                  <path d="M3.5 8h9M9 4.5 12.5 8 9 11.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
            </div>
          </div>
        </aside>
      )}

      {modalOpen && (
        <div
          onClick={() => setModalOpen(false)}
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Twelve C – Complete Practical Walkthrough"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl overflow-hidden rounded-lg border border-[#355A3B] bg-[#14261C] text-[#FAF7F2] shadow-hero"
          >
            <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-3 sm:px-5">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#6EE7B7]">
                  How to use Twelve C
                </p>
                <h2 className="font-display text-lg text-[#FAF7F2]">
                  Twelve C – Complete Practical Walkthrough
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href="/tutorial#walkthrough"
                  onClick={dismiss}
                  className="hidden h-9 items-center whitespace-nowrap rounded border border-white/20 px-3 text-xs font-medium text-[#FAF7F2] transition hover:border-[#6EE7B7] hover:text-[#6EE7B7] sm:inline-flex"
                >
                  Open full guide page
                </Link>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Close video preview"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-md text-[#FAF7F2]/80 transition hover:bg-white/10 hover:text-white"
                >
                  <svg viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true">
                    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
            </div>
            <div className="aspect-video w-full bg-black">
              <video
                className="h-full w-full object-contain"
                controls
                autoPlay
                playsInline
                poster="/videos/twelve-c-walkthrough-poster.jpg"
              >
                <source src="/videos/twelve-c-walkthrough.mp4" type="video/mp4" />
                <track
                  kind="captions"
                  src="/videos/twelve-c-walkthrough.vtt"
                  srcLang="en"
                  label="English steps"
                />
              </video>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
