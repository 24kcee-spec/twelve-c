"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "@/lib/theme-context";
import {
  buildCommandActions,
  CommandAction,
  CommandGroup,
  filterCommandActions,
} from "@/lib/bankingWorkspace";
import { Business } from "@/lib/types";

export function SearchIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function ActionIcon({ group }: { group: CommandGroup }) {
  if (group === "Current business" || group === "Businesses") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-ink-faint">
        <path d="M3 20h18M5 20V8l7-4 7 4v12" />
        <path d="M9 12h2M13 12h2M9 16h2M13 16h2" />
      </svg>
    );
  }
  if (group === "Preferences") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-ink-faint">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 3v2M12 19v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M3 12h2M19 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  }
  if (group === "Reference") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-ink-faint">
        <path d="M4 5.5C4 4.7 4.7 4 5.5 4H12v16H5.5A1.5 1.5 0 0 1 4 18.5v-13Z" />
        <path d="M20 5.5c0-.8-.7-1.5-1.5-1.5H12v16h6.5a1.5 1.5 0 0 0 1.5-1.5v-13Z" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-ink-faint">
      <rect x="3" y="4" width="7" height="7" rx="1" />
      <rect x="14" y="4" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="6" rx="1" />
      <rect x="14" y="14" width="7" height="6" rx="1" />
    </svg>
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  if (target.closest("[contenteditable='true']")) return true;
  return false;
}

const GROUP_ORDER: CommandGroup[] = [
  "Current business",
  "Businesses",
  "Navigation",
  "Reference",
  "Preferences",
];

export function CommandPalette({
  open,
  onOpen,
  onClose,
  businesses,
  currentBusiness,
  isStudyGuest,
  disabledShortcuts = false,
}: {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  businesses: Business[] | null;
  currentBusiness: Business | null;
  isStudyGuest: boolean;
  disabledShortcuts?: boolean;
}) {
  const router = useRouter();
  const { setTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingGRef = useRef<number | null>(null);

  const allActions = useMemo(
    () =>
      buildCommandActions({
        businesses,
        currentBusiness,
        isStudyGuest,
      }),
    [businesses, currentBusiness, isStudyGuest]
  );

  const filteredActions = useMemo(
    () => filterCommandActions(allActions, query),
    [allActions, query]
  );

  const groupedSections = useMemo(() => {
    const byGroup = new Map<CommandGroup, CommandAction[]>();
    for (const action of filteredActions) {
      const list = byGroup.get(action.group);
      if (list) list.push(action);
      else byGroup.set(action.group, [action]);
    }
    const sections: { group: CommandGroup; items: CommandAction[] }[] = [];
    for (const group of GROUP_ORDER) {
      const items = byGroup.get(group);
      if (items && items.length > 0) sections.push({ group, items });
    }
    return sections;
  }, [filteredActions]);

  // Flat list in display order so keyboard index always matches rendered groups
  const orderedActions = useMemo(
    () => groupedSections.flatMap((s) => s.items),
    [groupedSections]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery("");
    setActiveIndex(0);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 0);

    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  function handleClose(restoreFocus = true) {
    onClose();
    if (restoreFocus && previousFocusRef.current) {
      const el = previousFocusRef.current;
      previousFocusRef.current = null;
      window.setTimeout(() => el.focus(), 0);
    }
  }

  function executeAction(action: CommandAction) {
    if (action.theme) {
      setTheme(action.theme);
      handleClose(true);
      return;
    }
    if (action.href) {
      previousFocusRef.current = null;
      onClose();
      router.push(action.href);
    }
  }

  // Global Cmd/Ctrl+K + two-key Go shortcuts (g d, g h, g l, g a, g n)
  useEffect(() => {
    function clearPendingG() {
      if (pendingGRef.current !== null) {
        window.clearTimeout(pendingGRef.current);
        pendingGRef.current = null;
      }
    }

    function onGlobalKeyDown(event: KeyboardEvent) {
      const keyLower = event.key.toLowerCase();

      if ((event.metaKey || event.ctrlKey) && !event.altKey && keyLower === "k") {
        event.preventDefault();
        clearPendingG();
        if (open) handleClose(true);
        else onOpen();
        return;
      }

      if (open || disabledShortcuts) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isEditableTarget(event.target)) return;

      if (pendingGRef.current !== null) {
        clearPendingG();
        if (keyLower === "d") {
          event.preventDefault();
          router.push("/dashboard");
          return;
        }
        if (keyLower === "h") {
          event.preventDefault();
          router.push("/tutorial");
          return;
        }
        if (keyLower === "l") {
          event.preventDefault();
          router.push("/learn");
          return;
        }
        if (keyLower === "p") {
          event.preventDefault();
          router.push("/integrations");
          return;
        }
        if (keyLower === "a" && !isStudyGuest) {
          event.preventDefault();
          router.push("/account");
          return;
        }
        if (keyLower === "n" && currentBusiness) {
          event.preventDefault();
          router.push(`/dashboard/${currentBusiness.id}/new`);
          return;
        }
        return;
      }

      if (keyLower === "g") {
        pendingGRef.current = window.setTimeout(() => {
          pendingGRef.current = null;
        }, 900);
      }
    }

    document.addEventListener("keydown", onGlobalKeyDown);
    return () => {
      document.removeEventListener("keydown", onGlobalKeyDown);
      clearPendingG();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, disabledShortcuts, isStudyGuest, currentBusiness, router]);

  useEffect(() => {
    if (!open || orderedActions.length === 0) return;
    const active = orderedActions[activeIndex];
    if (active) {
      itemRefs.current[active.id]?.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open, orderedActions]);

  if (!open) return null;

  function onDialogKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      handleClose(true);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (orderedActions.length === 0) return;
      setActiveIndex((idx) => (idx + 1) % orderedActions.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (orderedActions.length === 0) return;
      setActiveIndex((idx) => (idx - 1 + orderedActions.length) % orderedActions.length);
      return;
    }
    if (event.key === "Enter") {
      const target = orderedActions[activeIndex];
      if (target) {
        event.preventDefault();
        executeAction(target);
      }
    }
  }

  let runningIndex = -1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-14 sm:pt-24"
      role="dialog"
      aria-modal="true"
      aria-label="Quick navigation search"
      onKeyDown={onDialogKeyDown}
    >
      <button
        type="button"
        aria-label="Close quick navigation"
        onClick={() => handleClose(true)}
        className="fixed inset-0 bg-ink/40 backdrop-blur-[1px]"
      />

      <div className="relative z-10 w-full max-w-xl overflow-hidden rounded-xl border border-line bg-surface shadow-card-raised">
        <div className="h-[3px] bg-gradient-to-r from-seal via-[#9EC494] to-seal" />

        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <span className="text-ink-faint">
            <SearchIcon size={17} />
          </span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a business, reconciliation, tax guide, or theme…"
            aria-label="Search commands and businesses"
            className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-faint focus:outline-none"
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-ink-faint transition hover:text-ink"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={() => handleClose(true)}
            className="shrink-0 rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[11px] text-ink-faint transition hover:text-ink"
          >
            ESC
          </button>
        </div>

        <div className="scrollbar-thin max-h-[min(60vh,420px)] overflow-y-auto p-2">
          {orderedActions.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <p className="text-sm font-medium text-ink">No matching destinations</p>
              <p className="mt-1 text-xs text-ink-faint">
                Try searching for a business name, &ldquo;reconciliation&rdquo;, &ldquo;tax guide&rdquo;, or &ldquo;dark&rdquo;.
              </p>
            </div>
          ) : (
            groupedSections.map((section, sectionIdx) => (
              <div key={section.group} className={sectionIdx > 0 ? "mt-2 border-t border-line pt-2" : ""}>
                <p className="px-3 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
                  {section.group}
                </p>
                <div className="space-y-0.5">
                  {section.items.map((action) => {
                    runningIndex += 1;
                    const idx = runningIndex;
                    const isActive = idx === activeIndex;
                    return (
                      <button
                        key={action.id}
                        ref={(el) => {
                          itemRefs.current[action.id] = el;
                        }}
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => executeAction(action)}
                        className={`flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left transition duration-100 ${
                          isActive
                            ? "bg-seal-soft text-ink"
                            : "text-ink-soft hover:bg-paper/70 hover:text-ink"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <ActionIcon group={action.group} />
                          <span className="min-w-0">
                            <span className={`block truncate text-sm ${isActive ? "font-semibold text-ink" : "font-medium"}`}>
                              {action.title}
                            </span>
                            {action.subtitle && (
                              <span className="block truncate text-xs text-ink-faint">
                                {action.subtitle}
                              </span>
                            )}
                          </span>
                        </span>
                        {action.shortcut && (
                          <kbd className="hidden shrink-0 rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[11px] text-ink-faint sm:inline-block">
                            {action.shortcut}
                          </kbd>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-paper/60 px-4 py-2 text-[11px] text-ink-faint">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Open</span>
          </div>
          <div className="hidden items-center gap-3 sm:flex">
            <span>G then D · Dashboard</span>
            <span>G then H · How it works</span>
            <span>⌘K · Toggle</span>
          </div>
        </div>
      </div>
    </div>
  );
}
