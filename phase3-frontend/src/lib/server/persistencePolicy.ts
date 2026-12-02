/**
 * TinyFish session-only exception to the production persistence guard.
 *
 * Core accounting/authentication requests remain fail-closed without shared
 * persistence. These limited connector requests accept their configuration
 * in each request, so a single web-agent run can complete without relying on
 * a prior Vercel function invocation's memory. The UI reports that history
 * and saved connector settings are temporary in this mode.
 */
export function isStatelessPluginRequest(segments: string[], method: string): boolean {
  const verb = method.toUpperCase();

  if (verb === "GET" && segments.length === 1 && segments[0] === "plugins") {
    return true;
  }
  if (segments[0] !== "plugins" || segments[1] !== "tinyfish") {
    return false;
  }
  if (verb === "PATCH" && segments.length === 2) {
    return true;
  }
  return verb === "POST" && segments.length === 3 && segments[2] === "run";
}
