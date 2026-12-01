"use client";

import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { getPublicBackLink } from "@/lib/navigation";

export type BreadcrumbItem = {
  label: string;
  href?: string;
};

export function PageBreadcrumb({
  backHref,
  backLabel,
  trail,
  className = "",
}: {
  backHref: string;
  backLabel: string;
  trail?: BreadcrumbItem[];
  className?: string;
}) {
  return (
    <nav aria-label="Breadcrumb" className={`mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3 ${className}`}>
      <Link
        href={backHref}
        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-ink-soft transition duration-150 hover:bg-surface hover:text-ink"
      >
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true" className="shrink-0">
          <path d="M10 3.5 5.5 8 10 12.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>{backLabel}</span>
      </Link>

      {trail && trail.length > 0 && (
        <ol className="hidden items-center gap-1.5 text-xs text-ink-faint sm:flex">
          {trail.map((item, idx) => (
            <li key={`${item.label}-${idx}`} className="flex items-center gap-1.5">
              {idx > 0 && <span aria-hidden="true">/</span>}
              {item.href ? (
                <Link href={item.href} className="max-w-[14rem] truncate transition hover:text-ink">
                  {item.label}
                </Link>
              ) : (
                <span className="max-w-[14rem] truncate font-medium text-ink-soft">{item.label}</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </nav>
  );
}

export function ContextualBackNav({ currentLabel }: { currentLabel: string }) {
  const { user } = useAuth();
  const back = getPublicBackLink(Boolean(user));

  return (
    <PageBreadcrumb
      backHref={back.href}
      backLabel={back.label}
      trail={[
        { label: user ? "Dashboard" : "Home", href: back.href },
        { label: currentLabel },
      ]}
    />
  );
}
