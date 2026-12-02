/**
 * Rewrites upstream Set-Cookie headers when Next.js proxies `/api/*` to the
 * FastAPI backend so cookies issued for FastAPI's `/auth` path travel back
 * to `/api/auth/*` on the frontend host with transport-appropriate attributes.
 */
export function rewriteUpstreamSetCookie(headerValue: string, isSecure: boolean): string {
  const parts = headerValue
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return headerValue;

  const nameValue = parts[0];
  const attrs: string[] = [];
  let hasPath = false;
  let hasSameSite = false;
  let hasSecure = false;

  for (let i = 1; i < parts.length; i++) {
    const attr = parts[i];
    const eqIdx = attr.indexOf("=");
    const key = (eqIdx === -1 ? attr : attr.slice(0, eqIdx)).trim();
    const val = eqIdx === -1 ? "" : attr.slice(eqIdx + 1).trim();
    const lowerKey = key.toLowerCase();

    // Strip Domain so the browser scopes the cookie to the frontend host.
    if (lowerKey === "domain") {
      continue;
    }

    if (lowerKey === "path") {
      hasPath = true;
      const rewrittenPath = val === "/auth" || val.startsWith("/auth/")
        ? `/api${val}`
        : val || "/api/auth";
      attrs.push(`Path=${rewrittenPath}`);
      continue;
    }

    if (lowerKey === "secure") {
      if (isSecure) {
        hasSecure = true;
        attrs.push("Secure");
      }
      continue;
    }

    if (lowerKey === "samesite") {
      hasSameSite = true;
      if (!isSecure && val.toLowerCase() === "none") {
        attrs.push("SameSite=Lax");
      } else {
        attrs.push(`SameSite=${val || (isSecure ? "None" : "Lax")}`);
      }
      continue;
    }

    attrs.push(attr);
  }

  if (!hasPath) {
    attrs.push("Path=/api/auth");
  }
  if (isSecure && !hasSecure) {
    attrs.push("Secure");
  }
  if (!hasSameSite) {
    attrs.push(isSecure ? "SameSite=None" : "SameSite=Lax");
  }

  return [nameValue, ...attrs].join("; ");
}


/**
 * Resolve the API path sent to the external Phase 2 service.
 * Its FastAPI root (GET /) is the health endpoint; the browser-facing
 * GET /api/health endpoint is translated to that root response.
 */
export function getBackendTargetPath(segments: string[], method: string): string {
  if (method.toUpperCase() === "GET" && segments.length === 1 && segments[0] === "health") {
    return "/";
  }
  return "/" + segments.join("/");
}
