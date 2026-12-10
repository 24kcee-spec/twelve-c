import crypto from "crypto";
import dns from "dns/promises";
import net from "net";
import {
  PluginConfigFields,
  PluginId,
  PluginLinkUpdate,
  PluginOut,
  PluginSyncItem,
  PluginSyncSummary,
} from "@/lib/types";
import { ensurePgSchema, pgEnforceTinyFishQuota, pgGetPluginLink, pgUpsertPluginLink } from "./pgAdapter";
import { getStore, StoredPluginLink } from "./store";

export const PLUGIN_IDS: PluginId[] = ["vercel", "render", "neon", "tinyfish"];

export function isValidPluginId(value: string): value is PluginId {
  return (PLUGIN_IDS as string[]).includes(value);
}

interface PluginMetadata {
  id: PluginId;
  name: string;
  category: string;
  description: string;
  docsUrl: string;
  requiredEnvVars: string[];
  isEnvConfigured: () => boolean;
  defaultConfig: () => PluginConfigFields;
}

const PLUGIN_CATALOG: Record<PluginId, PluginMetadata> = {
  vercel: {
    id: "vercel",
    name: "Vercel",
    category: "Frontend hosting",
    description:
      "Links Twelve C's Next.js web workspace to your Vercel project and fetches live project metadata and recent deployments.",
    docsUrl: "https://vercel.com/docs/rest-api",
    requiredEnvVars: ["VERCEL_TOKEN", "VERCEL_PROJECT_ID"],
    isEnvConfigured: () => Boolean(process.env.VERCEL_TOKEN),
    defaultConfig: () => ({
      project_id: process.env.VERCEL_PROJECT_ID || "",
      team_id: process.env.VERCEL_TEAM_ID || "",
    }),
  },
  render: {
    id: "render",
    name: "Render",
    category: "Backend API",
    description:
      "Links Twelve C's FastAPI service on Render so you can inspect live service state, view recent deploys, and queue a deploy.",
    docsUrl: "https://api-docs.render.com/reference/introduction",
    requiredEnvVars: ["RENDER_API_KEY", "RENDER_SERVICE_ID"],
    isEnvConfigured: () => Boolean(process.env.RENDER_API_KEY),
    defaultConfig: () => ({
      service_id: process.env.RENDER_SERVICE_ID || "",
    }),
  },
  neon: {
    id: "neon",
    name: "Neon",
    category: "PostgreSQL database",
    description:
      "Links Twelve C's serverless PostgreSQL project on Neon over HTTPS to inspect branches, compute endpoints, and databases.",
    docsUrl: "https://api-docs.neon.tech/reference/getting-started-with-neon-api",
    requiredEnvVars: ["NEON_API_KEY", "NEON_PROJECT_ID"],
    isEnvConfigured: () => Boolean(process.env.NEON_API_KEY),
    defaultConfig: () => ({
      project_id: process.env.NEON_PROJECT_ID || "",
      branch_id: process.env.NEON_BRANCH_ID || "",
    }),
  },
  tinyfish: {
    id: "tinyfish",
    name: "TinyFish",
    category: "Web agent automation",
    description:
      "Connects the TinyFish Web Agent API to extract structured tax notices or ZiG/USD interbank rates from public HTTPS sources.",
    docsUrl: "https://docs.tinyfish.ai",
    requiredEnvVars: ["TINYFISH_API_KEY"],
    isEnvConfigured: () => Boolean(process.env.TINYFISH_API_KEY),
    defaultConfig: () => ({
      target_url: "https://www.rbz.co.zw",
      goal: "Extract the latest published ZiG per USD interbank exchange rate and date.",
    }),
  },
};

function sanitizeResourceId(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") throw new Error("Identifier must be a string");
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length > 120 || !/^[a-zA-Z0-9._:/-]+$/.test(trimmed)) {
    throw new Error("Identifier contains unsupported characters");
  }
  return trimmed;
}

function isPrivateOrBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".localhost")
  ) {
    return true;
  }

  const ipType = net.isIP(lower);
  if (ipType === 4) {
    const octets = lower.split(".").map((n) => parseInt(n, 10));
    if (octets.length !== 4 || octets.some((n) => !Number.isFinite(n))) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }

  if (ipType === 6) {
    if (lower.startsWith("::ffff:")) {
      const mapped = lower.slice(7);
      if (net.isIP(mapped) === 4) {
        return isPrivateOrBlockedHostname(mapped);
      }
      const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexMatch) {
        const hi = parseInt(hexMatch[1], 16);
        const lo = parseInt(hexMatch[2], 16);
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrBlockedHostname(ipv4);
      }
      return true;
    }
    if (
      lower === "::" ||
      lower === "::1" ||
      lower.startsWith("fe80:") ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("ff") ||
      lower.startsWith("64:ff9b:")
    ) {
      return true;
    }
    return false;
  }

  return false;
}

export function validatePublicHttpsUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, error: "Target URL is required" };
  if (trimmed.length > 500) return { ok: false, error: "Target URL is too long" };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid URL format" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Target URL must use https://" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Target URL cannot include embedded credentials" };
  }
  if (parsed.port && parsed.port !== "443") {
    return { ok: false, error: "Only standard HTTPS port 443 is permitted" };
  }
  if (isPrivateOrBlockedHostname(parsed.hostname)) {
    return { ok: false, error: "Private, loopback, and link-local hosts are blocked" };
  }

  return { ok: true, url: parsed.toString() };
}

export async function assertPublicDnsResolution(rawUrl: string): Promise<void> {
  const host = new URL(rawUrl).hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (isPrivateOrBlockedHostname(host)) {
      throw new Error("Private, loopback, and link-local hosts are blocked");
    }
    return;
  }
  let records: { address: string }[];
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error("Unable to verify public DNS resolution for the target URL");
  }
  if (!records || records.length === 0) {
    throw new Error("Target URL did not resolve to any public network address");
  }
  for (const rec of records) {
    if (isPrivateOrBlockedHostname(rec.address)) {
      throw new Error("Target URL resolved to a restricted network address");
    }
  }
}

export function isRenderDeployAuthorized(email: string | null | undefined): boolean {
  const rawList = (process.env.RENDER_DEPLOY_ADMIN_EMAILS || "").trim();
  if (!rawList || !email) return false;
  const allowlist = new Set(
    rawList
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  return allowlist.has(email.trim().toLowerCase());
}

const TINYFISH_WINDOW_MS = 60 * 60 * 1000;
const TINYFISH_MAX_RUNS_PER_WINDOW = 10;
const globalForQuota = globalThis as unknown as {
  __twelveCTinyFishUsage?: Map<string, number[]>;
};

async function enforceTinyFishQuota(userId: string): Promise<void> {
  if (await ensurePgSchema()) {
    const allowed = await pgEnforceTinyFishQuota(
      userId,
      TINYFISH_WINDOW_MS,
      TINYFISH_MAX_RUNS_PER_WINDOW
    );
    if (!allowed) {
      throw new Error("TinyFish run quota exceeded (maximum 10 runs per hour per user).");
    }
    return;
  }
  const map = (globalForQuota.__twelveCTinyFishUsage ??= new Map<string, number[]>());
  const now = Date.now();
  const recent = (map.get(userId) ?? []).filter((ts: number) => now - ts < TINYFISH_WINDOW_MS);
  if (recent.length >= TINYFISH_MAX_RUNS_PER_WINDOW) {
    throw new Error("TinyFish run quota exceeded (maximum 10 runs per hour per user).");
  }
  recent.push(now);
  map.set(userId, recent);
}

function linkKey(userId: string, pluginId: PluginId): string {
  return `${userId}:${pluginId}`;
}

async function getOrCreateLink(userId: string, pluginId: PluginId): Promise<StoredPluginLink> {
  if (await ensurePgSchema()) {
    const existingPg = await pgGetPluginLink(userId, pluginId);
    if (existingPg) return existingPg;
  } else {
    const existingMem = getStore().pluginLinks.get(linkKey(userId, pluginId));
    if (existingMem) return existingMem;
  }

  const meta = PLUGIN_CATALOG[pluginId];
  const created: StoredPluginLink = {
    userId,
    pluginId,
    enabled: meta.isEnvConfigured(),
    config: meta.defaultConfig(),
    lastSync: null,
    updatedAt: new Date().toISOString(),
  };
  await saveLink(created);
  return created;
}

async function saveLink(link: StoredPluginLink): Promise<void> {
  if (await ensurePgSchema()) {
    await pgUpsertPluginLink(link);
  } else {
    getStore().pluginLinks.set(linkKey(link.userId, link.pluginId), link);
  }
}

function toPluginOut(link: StoredPluginLink, statePersistent: boolean): PluginOut {
  const meta = PLUGIN_CATALOG[link.pluginId];
  return {
    id: meta.id,
    name: meta.name,
    category: meta.category,
    description: meta.description,
    docs_url: meta.docsUrl,
    env_configured: meta.isEnvConfigured(),
    required_env_vars: meta.requiredEnvVars,
    enabled: link.enabled,
    config: { ...link.config },
    last_sync: link.lastSync,
    updated_at: link.updatedAt,
    state_persistent: statePersistent,
  };
}

export async function listPluginsForUser(userId: string): Promise<PluginOut[]> {
  const statePersistent = await ensurePgSchema();
  const links = await Promise.all(PLUGIN_IDS.map((id) => getOrCreateLink(userId, id)));
  return links.map((link) => toPluginOut(link, statePersistent));
}

export async function updatePluginForUser(
  userId: string,
  pluginId: PluginId,
  patch: PluginLinkUpdate
): Promise<PluginOut> {
  const link = await getOrCreateLink(userId, pluginId);
  const nextConfig: PluginConfigFields = { ...link.config };

  if (patch.config) {
    if (patch.config.project_id !== undefined) {
      nextConfig.project_id = sanitizeResourceId(patch.config.project_id);
    }
    if (patch.config.team_id !== undefined) {
      nextConfig.team_id = sanitizeResourceId(patch.config.team_id);
    }
    if (patch.config.service_id !== undefined) {
      nextConfig.service_id = sanitizeResourceId(patch.config.service_id);
    }
    if (patch.config.branch_id !== undefined) {
      nextConfig.branch_id = sanitizeResourceId(patch.config.branch_id);
    }
    if (patch.config.target_url !== undefined) {
      const trimmedUrl = patch.config.target_url.trim();
      if (trimmedUrl === "") {
        nextConfig.target_url = "";
      } else {
        const check = validatePublicHttpsUrl(trimmedUrl);
        if (!check.ok) throw new Error(check.error);
        nextConfig.target_url = check.url;
      }
    }
    if (patch.config.goal !== undefined) {
      const trimmedGoal = patch.config.goal.trim();
      if (trimmedGoal.length > 500) throw new Error("Goal must be 500 characters or fewer");
      nextConfig.goal = trimmedGoal;
    }
  }

  if (typeof patch.enabled === "boolean") {
    link.enabled = patch.enabled;
  }
  link.config = nextConfig;
  link.updatedAt = new Date().toISOString();
  await saveLink(link);
  return toPluginOut(link, await ensurePgSchema());
}

export async function fetchJsonSafe(
  url: string,
  init: RequestInit,
  timeoutMs = 10000
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null; errorMessage?: string }> {
  try {
    const res = await fetch(url, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        status: res.status,
        data: null,
        errorMessage: "Upstream API redirect responses are blocked",
      };
    }
    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) {
      const msg =
        (parsed && typeof parsed.message === "string" && parsed.message) ||
        (parsed && typeof parsed.error === "object" && parsed.error && typeof (parsed.error as { message?: unknown }).message === "string"
          ? ((parsed.error as { message: string }).message)
          : undefined) ||
        `Upstream API returned HTTP ${res.status}`;
      return { ok: false, status: res.status, data: parsed, errorMessage: msg };
    }
    return { ok: true, status: res.status, data: parsed };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      data: null,
      errorMessage: err instanceof Error ? err.message : "Network request failed",
    };
  }
}

async function syncVercel(link: StoredPluginLink): Promise<PluginSyncSummary> {
  const now = new Date().toISOString();
  const token = process.env.VERCEL_TOKEN;
  const projectId = (link.config.project_id || process.env.VERCEL_PROJECT_ID || "").trim();
  const teamId = (link.config.team_id || process.env.VERCEL_TEAM_ID || "").trim();

  if (!token) {
    return {
      synced_at: now,
      ok: false,
      headline: "VERCEL_TOKEN is not configured on the server",
      details: [],
      items: [],
      error: "Set VERCEL_TOKEN and VERCEL_PROJECT_ID in server environment secrets to enable live sync.",
    };
  }
  if (!projectId) {
    return {
      synced_at: now,
      ok: false,
      headline: "Vercel Project ID is missing",
      details: [],
      items: [],
      error: "Enter your Vercel Project ID or configure VERCEL_PROJECT_ID in server environment secrets.",
    };
  }

  const teamQuery = teamId ? `?teamId=${encodeURIComponent(teamId)}` : "";
  const headers = { Authorization: `Bearer ${token}` };

  const projectRes = await fetchJsonSafe(
    `https://api.vercel.com/v9/projects/${encodeURIComponent(projectId)}${teamQuery}`,
    { headers }
  );

  if (!projectRes.ok || !projectRes.data) {
    return {
      synced_at: now,
      ok: false,
      headline: "Failed to sync Vercel project",
      details: [{ label: "Project ID", value: projectId }],
      items: [],
      error: projectRes.errorMessage || "Vercel API request failed",
    };
  }

  const depsQuery = new URLSearchParams({ projectId, limit: "5" });
  if (teamId) depsQuery.set("teamId", teamId);

  const deploysRes = await fetchJsonSafe(
    `https://api.vercel.com/v6/deployments?${depsQuery.toString()}`,
    { headers }
  );

  const rawDeployments = Array.isArray(deploysRes.data?.deployments)
    ? (deploysRes.data?.deployments as Record<string, unknown>[])
    : [];

  const items: PluginSyncItem[] = rawDeployments.map((d) => ({
    id: String(d.uid || d.id || ""),
    title: String(d.url || d.name || "Deployment"),
    subtitle: String(d.target || "preview"),
    state: String(d.state || d.readyState || "UNKNOWN"),
    url: d.url ? `https://${String(d.url)}` : undefined,
    timestamp: typeof d.created === "number" ? new Date(d.created).toISOString() : undefined,
  }));

  const projName = String(projectRes.data.name || projectId);
  const framework = String(projectRes.data.framework || "nextjs");
  const nodeVersion = String(projectRes.data.nodeVersion || "22.x");

  return {
    synced_at: now,
    ok: true,
    headline: `Connected to ${projName}`,
    details: [
      { label: "Project", value: projName },
      { label: "Framework", value: framework },
      { label: "Node version", value: nodeVersion },
      { label: "Recent deployments", value: String(items.length) },
    ],
    items,
  };
}

async function syncRender(link: StoredPluginLink): Promise<PluginSyncSummary> {
  const now = new Date().toISOString();
  const apiKey = process.env.RENDER_API_KEY;
  const serviceId = (link.config.service_id || process.env.RENDER_SERVICE_ID || "").trim();

  if (!apiKey) {
    return {
      synced_at: now,
      ok: false,
      headline: "RENDER_API_KEY is not configured on the server",
      details: [],
      items: [],
      error: "Set RENDER_API_KEY and RENDER_SERVICE_ID in server environment secrets to enable live sync.",
    };
  }
  if (!serviceId) {
    return {
      synced_at: now,
      ok: false,
      headline: "Render Service ID is missing",
      details: [],
      items: [],
      error: "Enter your Render Service ID (e.g. srv-...) or configure RENDER_SERVICE_ID on the server.",
    };
  }

  const headers = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };
  const serviceRes = await fetchJsonSafe(
    `https://api.render.com/v1/services/${encodeURIComponent(serviceId)}`,
    { headers }
  );

  if (!serviceRes.ok || !serviceRes.data) {
    return {
      synced_at: now,
      ok: false,
      headline: "Failed to sync Render service",
      details: [{ label: "Service ID", value: serviceId }],
      items: [],
      error: serviceRes.errorMessage || "Render API request failed",
    };
  }

  const svc = (serviceRes.data.service as Record<string, unknown> | undefined) || serviceRes.data;
  const deploysRes = await fetchJsonSafe(
    `https://api.render.com/v1/services/${encodeURIComponent(serviceId)}/deploys?limit=5`,
    { headers }
  );

  const rawList = Array.isArray(deploysRes.data)
    ? (deploysRes.data as Record<string, unknown>[])
    : [];

  const items: PluginSyncItem[] = rawList.map((entry) => {
    const dep = (entry.deploy as Record<string, unknown> | undefined) || entry;
    const commit = dep.commit as { message?: string } | undefined;
    return {
      id: String(dep.id || ""),
      title: commit?.message ? commit.message.split("\n")[0] : `Deploy ${String(dep.id || "")}`,
      subtitle: String(dep.trigger || "manual"),
      state: String(dep.status || "unknown"),
      timestamp: typeof dep.createdAt === "string" ? dep.createdAt : undefined,
    };
  });

  const svcName = String(svc.name || serviceId);
  const svcType = String(svc.type || "web_service");
  const suspended = String(svc.suspended || "not_suspended");
  const svcDetails = svc.serviceDetails as { url?: string; region?: string } | undefined;

  return {
    synced_at: now,
    ok: true,
    headline: `Connected to ${svcName}`,
    details: [
      { label: "Service", value: svcName },
      { label: "Type", value: svcType },
      { label: "Status", value: suspended === "suspended" ? "Suspended" : "Active" },
      ...(svcDetails?.region ? [{ label: "Region", value: svcDetails.region }] : []),
      ...(svcDetails?.url ? [{ label: "URL", value: svcDetails.url }] : []),
    ],
    items,
  };
}

async function syncNeon(link: StoredPluginLink): Promise<PluginSyncSummary> {
  const now = new Date().toISOString();
  const apiKey = process.env.NEON_API_KEY;
  const projectId = (link.config.project_id || process.env.NEON_PROJECT_ID || "").trim();
  const branchId = (link.config.branch_id || process.env.NEON_BRANCH_ID || "").trim();

  if (!apiKey) {
    return {
      synced_at: now,
      ok: false,
      headline: "NEON_API_KEY is not configured on the server",
      details: [],
      items: [],
      error: "Set NEON_API_KEY and NEON_PROJECT_ID in server environment secrets to enable live sync.",
    };
  }
  if (!projectId) {
    return {
      synced_at: now,
      ok: false,
      headline: "Neon Project ID is missing",
      details: [],
      items: [],
      error: "Enter your Neon Project ID or configure NEON_PROJECT_ID in server environment secrets.",
    };
  }

  const headers = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };
  const projRes = await fetchJsonSafe(
    `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}`,
    { headers }
  );

  if (!projRes.ok || !projRes.data) {
    return {
      synced_at: now,
      ok: false,
      headline: "Failed to sync Neon project",
      details: [{ label: "Project ID", value: projectId }],
      items: [],
      error: projRes.errorMessage || "Neon API request failed",
    };
  }

  const project = (projRes.data.project as Record<string, unknown> | undefined) || projRes.data;
  const branchesRes = await fetchJsonSafe(
    `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/branches`,
    { headers }
  );
  const branches = Array.isArray(branchesRes.data?.branches)
    ? (branchesRes.data?.branches as Record<string, unknown>[])
    : [];

  const targetBranchId =
    branchId ||
    String(branches.find((b) => b.primary === true)?.id || branches[0]?.id || "");

  let databases: Record<string, unknown>[] = [];
  if (targetBranchId) {
    const dbRes = await fetchJsonSafe(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(targetBranchId)}/databases`,
      { headers }
    );
    if (Array.isArray(dbRes.data?.databases)) {
      databases = dbRes.data.databases as Record<string, unknown>[];
    }
  }

  const items: PluginSyncItem[] = branches.slice(0, 6).map((b) => ({
    id: String(b.id || ""),
    title: `Branch: ${String(b.name || b.id || "main")}`,
    subtitle: b.primary ? "Primary branch" : "Preview / secondary branch",
    state: String(b.current_state || "ready"),
    timestamp: typeof b.updated_at === "string" ? b.updated_at : undefined,
  }));

  return {
    synced_at: now,
    ok: true,
    headline: `Connected to ${String(project.name || projectId)}`,
    details: [
      { label: "Project", value: String(project.name || projectId) },
      { label: "Postgres", value: `v${String(project.pg_version || "16")}` },
      { label: "Region", value: String(project.region_id || "unknown") },
      {
        label: "Databases",
        value: databases.length > 0 ? databases.map((d) => String(d.name)).join(", ") : "None listed",
      },
    ],
    items,
  };
}

async function syncTinyFish(link: StoredPluginLink): Promise<PluginSyncSummary> {
  const now = new Date().toISOString();
  const apiKey = process.env.TINYFISH_API_KEY;
  if (!apiKey) {
    return {
      synced_at: now,
      ok: false,
      headline: "TINYFISH_API_KEY is not configured on the server",
      details: [],
      items: [],
      error: "Set TINYFISH_API_KEY in server environment secrets to run TinyFish web automation tasks.",
    };
  }

  return {
    synced_at: now,
    ok: true,
    headline: "TinyFish Web Agent ready",
    details: [
      { label: "Endpoint", value: "https://agent.tinyfish.ai/v1/automation/run" },
      { label: "Default URL", value: link.config.target_url || "Not set" },
    ],
    items: link.lastSync?.items ?? [],
  };
}

export async function syncPluginForUser(userId: string, pluginId: PluginId): Promise<PluginOut> {
  const link = await getOrCreateLink(userId, pluginId);

  let summary: PluginSyncSummary;
  if (pluginId === "vercel") summary = await syncVercel(link);
  else if (pluginId === "render") summary = await syncRender(link);
  else if (pluginId === "neon") summary = await syncNeon(link);
  else summary = await syncTinyFish(link);

  link.lastSync = summary;
  link.updatedAt = new Date().toISOString();
  await saveLink(link);
  return toPluginOut(link, await ensurePgSchema());
}

export async function triggerRenderDeployForUser(userId: string): Promise<PluginOut> {
  const link = await getOrCreateLink(userId, "render");
  const now = new Date().toISOString();
  const apiKey = process.env.RENDER_API_KEY;
  const serviceId = (link.config.service_id || process.env.RENDER_SERVICE_ID || "").trim();

  if (!apiKey) {
    throw new Error("RENDER_API_KEY is not configured on the server");
  }
  if (!serviceId) {
    throw new Error("Render Service ID is required before triggering a deploy");
  }

  const res = await fetchJsonSafe(
    `https://api.render.com/v1/services/${encodeURIComponent(serviceId)}/deploys`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ clearCache: "do_not_clear" }),
    }
  );

  if (!res.ok) {
    throw new Error(res.errorMessage || "Failed to trigger Render deploy");
  }

  const deployId = String(res.data?.id || "queued");
  const deployStatus = String(res.data?.status || "created");
  const refreshed = await syncRender(link);
  refreshed.headline = `Deploy queued (${deployId})`;
  refreshed.items = [
    {
      id: deployId,
      title: `Triggered deploy ${deployId}`,
      subtitle: "Twelve C plugin",
      state: deployStatus,
      timestamp: now,
    },
    ...refreshed.items.filter((item) => item.id !== deployId),
  ].slice(0, 5);

  link.lastSync = refreshed;
  link.updatedAt = now;
  await saveLink(link);
  return toPluginOut(link, await ensurePgSchema());
}

export async function runTinyFishForUser(
  userId: string,
  targetUrl: string,
  goal: string
): Promise<PluginOut> {
  const link = await getOrCreateLink(userId, "tinyfish");
  const now = new Date().toISOString();
  const apiKey = process.env.TINYFISH_API_KEY;

  const urlCheck = validatePublicHttpsUrl(targetUrl);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }
  await assertPublicDnsResolution(urlCheck.url);

  const cleanGoal = goal.trim();
  if (!cleanGoal) {
    throw new Error("Automation goal is required");
  }
  if (cleanGoal.length > 500) {
    throw new Error("Automation goal must be 500 characters or fewer");
  }

  if (!apiKey) {
    throw new Error("TINYFISH_API_KEY is not configured on the server");
  }
  await enforceTinyFishQuota(userId);

  const res = await fetchJsonSafe(
    "https://agent.tinyfish.ai/v1/automation/run",
    {
      method: "POST",
      headers: {
        "X-API-Key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        url: urlCheck.url,
        goal: cleanGoal,
      }),
    },
    30000
  );

  if (!res.ok || !res.data) {
    const failedSummary: PluginSyncSummary = {
      synced_at: now,
      ok: false,
      headline: "TinyFish web agent run failed",
      details: [{ label: "Target URL", value: urlCheck.url }],
      items: link.lastSync?.items ?? [],
      error: res.errorMessage || "TinyFish API request failed",
    };
    link.lastSync = failedSummary;
    link.updatedAt = now;
    await saveLink(link);
    throw new Error(failedSummary.error);
  }

  const runId = String(res.data.run_id || res.data.id || crypto.randomUUID());
  const status = String(res.data.status || "COMPLETED");
  const resultPayload = res.data.result ?? res.data.data ?? res.data.output ?? res.data;
  const previewText =
    typeof resultPayload === "string"
      ? resultPayload.slice(0, 280)
      : JSON.stringify(resultPayload).slice(0, 280);

  const prevItems = link.lastSync?.items ?? [];
  const nextItems: PluginSyncItem[] = [
    {
      id: runId,
      title: cleanGoal,
      subtitle: previewText,
      state: status,
      url: urlCheck.url,
      timestamp: now,
    },
    ...prevItems,
  ].slice(0, 5);

  link.config = {
    ...link.config,
    target_url: urlCheck.url,
    goal: cleanGoal,
  };
  link.lastSync = {
    synced_at: now,
    ok: true,
    headline: `Agent run ${status.toLowerCase()}`,
    details: [
      { label: "Run ID", value: runId },
      { label: "Target URL", value: urlCheck.url },
      { label: "Extracted output", value: previewText },
    ],
    items: nextItems,
  };
  link.updatedAt = now;
  await saveLink(link);
  return toPluginOut(link, await ensurePgSchema());
}
