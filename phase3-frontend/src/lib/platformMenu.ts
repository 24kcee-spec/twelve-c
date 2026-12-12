import { getBusinessViewHref, isRouteActive } from "./navigation";

export type PlatformMenuItem = {
  id: string;
  label: string;
  description: string;
  href: string;
};

export type PlatformLegalItem = {
  id: string;
  label: string;
  href: string;
};

export type PlatformMenuSections = {
  capabilities: PlatformMenuItem[];
  guides: PlatformMenuItem[];
  legal: PlatformLegalItem[];
};

export function getPlatformMenuSections(options: {
  isSignedIn: boolean;
  isStudyGuest?: boolean;
  currentBusinessId?: string | null;
  currentBusinessName?: string | null;
}): PlatformMenuSections {
  const { isSignedIn, currentBusinessId, currentBusinessName } = options;

  const capabilities: PlatformMenuItem[] = isSignedIn
    ? [
        {
          id: "dashboard",
          label: "All businesses",
          description: "Portfolio overview, due dates & saved entities",
          href: "/dashboard",
        },
        {
          id: "calculator",
          label: "QPD calculator",
          description: currentBusinessName
            ? `New quarterly run for ${currentBusinessName}`
            : "USD & ZiG computation, W1–W4 and TaRMS preparation figures",
          href: currentBusinessId ? `/dashboard/${currentBusinessId}/new` : "/dashboard",
        },
        {
          id: "reconciliation",
          label: "Payment ledger & reconciliation",
          description: "Record ZIMRA remittances & track balances",
          href: currentBusinessId
            ? getBusinessViewHref(currentBusinessId, "reconciliation")
            : "/dashboard",
        },
        ...(currentBusinessId
          ? [
              {
                id: "history",
                label: "Calculation history",
                description: `Saved QPD filings for ${currentBusinessName ?? "this entity"}`,
                href: getBusinessViewHref(currentBusinessId, "history"),
              },
            ]
          : []),
        {
          id: "integrations",
          label: "Integrations & exports",
          description: "Accounting sync, Excel workbooks & PDF",
          href: "/integrations",
        },
      ]
    : [
        {
          id: "study",
          label: "Research study mode",
          description: "Try the QPD calculator and ledger anonymously",
          href: "/study",
        },
        {
          id: "calculator-overview",
          label: "QPD calculator & working papers",
          description: "USD & ZiG computation, W1–W4 and reviewable QPD working papers",
          href: "/tutorial#walkthrough",
        },
        {
          id: "workspace-login",
          label: "Business portfolio",
          description: "Sign in for entities, assets & history",
          href: "/login",
        },
        {
          id: "create-account",
          label: "Create free account",
          description: "Save calculations across tax years",
          href: "/register",
        },
      ];

  const guides: PlatformMenuItem[] = [
    {
      id: "tutorial",
      label: "How Twelve C works",
      description: "Video walkthrough, method & example",
      href: "/tutorial",
    },
    {
      id: "learn",
      label: "Know your taxes",
      description: "2026 ZIMRA rules & currency basis",
      href: "/learn",
    },
    {
      id: "dates",
      label: "2026 QPD schedule",
      description: "Mar 25 · Jun 25 · Sep 25 · Dec 20",
      href: "/tutorial#dates",
    },
  ];

  const legal: PlatformLegalItem[] = [
    { id: "disclaimer", label: "Disclaimer", href: "/legal/disclaimer" },
    { id: "privacy", label: "Privacy Policy", href: "/legal/privacy-policy" },
    { id: "terms", label: "Terms of Service", href: "/legal/terms-of-service" },
  ];

  return { capabilities, guides, legal };
}

export function isPlatformMenuItemActive(
  pathname: string | null | undefined,
  href: string,
): boolean {
  if (!pathname) return false;
  const basePath = href.split("#")[0]?.split("?")[0] ?? href;
  if (!basePath || href.includes("#") || href.includes("?")) return false;
  return isRouteActive(pathname, basePath);
}
