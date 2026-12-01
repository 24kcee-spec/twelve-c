export type BusinessView = "overview" | "reconciliation" | "history";

export function isRouteActive(pathname: string | null | undefined, href: string): boolean {
  if (!pathname) return false;
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function isDashboardArea(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === "/dashboard" || pathname.startsWith("/dashboard/");
}

export function extractBusinessId(pathname: string | null | undefined): string | null {
  if (!pathname) return null;
  const match = pathname.match(/^\/dashboard\/([^/]+)/);
  return match?.[1] ?? null;
}

export function getBusinessViewHref(businessId: string, view: BusinessView): string {
  if (view === "overview") return `/dashboard/${businessId}`;
  return `/dashboard/${businessId}?view=${view}`;
}

export function normalizeBusinessView(viewParam: string | null | undefined): BusinessView {
  if (viewParam === "reconciliation" || viewParam === "history") {
    return viewParam;
  }
  return "overview";
}

export function getPublicBackLink(isSignedIn: boolean): { href: string; label: string } {
  return isSignedIn
    ? { href: "/dashboard", label: "Back to dashboard" }
    : { href: "/", label: "Back to home" };
}
