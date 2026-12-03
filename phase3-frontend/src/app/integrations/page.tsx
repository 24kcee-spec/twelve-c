"use client";

import { useEffect, useMemo, useState } from "react";
import { AuthGuard } from "@/components/AuthGuard";
import { PageBreadcrumb } from "@/components/PageBreadcrumb";
import { TopBar } from "@/components/TopBar";
import { Button, Card, ErrorNote, Eyebrow, Field } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { ApiError, PluginConfigFields, PluginId, PluginOut } from "@/lib/types";

type PluginFilter = "all" | "linked" | "ready";

const TINYFISH_PRESETS = [
  {
    label: "RBZ interbank rate",
    url: "https://www.rbz.co.zw",
    goal: "Extract the latest published ZiG per USD interbank exchange rate and effective date.",
  },
  {
    label: "ZIMRA public notices",
    url: "https://www.zimra.co.zw",
    goal: "List the three most recent public tax or QPD notices and their publication dates.",
  },
];

function safeHttpsHref(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function errorDetail(err: unknown, fallback: string): string {
  if (err instanceof ApiError && typeof err.detail === "string") {
    return err.detail;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

function PluginCard({
  plugin,
  onUpdated,
}: {
  plugin: PluginOut;
  onUpdated: (updated: PluginOut) => void;
}) {
  const [config, setConfig] = useState<PluginConfigFields>(plugin.config);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setConfig(plugin.config);
  }, [plugin.config]);

  async function toggleLinked() {
    setError("");
    setNotice("");
    setSaving(true);
    try {
      const updated = await api.updatePlugin(plugin.id, { enabled: !plugin.enabled });
      onUpdated(updated);
      setNotice(updated.enabled ? `${plugin.name} linked to workspace.` : `${plugin.name} unlinked.`);
    } catch (err) {
      setError(errorDetail(err, `Could not update ${plugin.name} link state.`));
    } finally {
      setSaving(false);
    }
  }

  async function saveConfig(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setSaving(true);
    try {
      const updated = await api.updatePlugin(plugin.id, { config });
      onUpdated(updated);
      setNotice("Connector target settings saved.");
    } catch (err) {
      setError(errorDetail(err, `Could not save ${plugin.name} settings.`));
    } finally {
      setSaving(false);
    }
  }

  async function runSync() {
    setError("");
    setNotice("");
    setSyncing(true);
    try {
      const updated = await api.syncPlugin(plugin.id);
      onUpdated(updated);
      if (updated.last_sync?.error) {
        setError(updated.last_sync.error);
      } else {
        setNotice(`${plugin.name} synced.`);
      }
    } catch (err) {
      setError(errorDetail(err, `Could not sync ${plugin.name}.`));
    } finally {
      setSyncing(false);
    }
  }

  async function runRenderDeploy() {
    setError("");
    setNotice("");
    setActing(true);
    try {
      const updated = await api.triggerRenderDeploy();
      onUpdated(updated);
      setNotice("Render deploy queued.");
    } catch (err) {
      setError(errorDetail(err, "Could not trigger Render deploy."));
    } finally {
      setActing(false);
    }
  }

  async function runTinyFish() {
    setError("");
    setNotice("");
    setActing(true);
    try {
      const updated = await api.runTinyFishAgent({
        url: config.target_url || "",
        goal: config.goal || "",
      });
      onUpdated(updated);
      setNotice("TinyFish agent run completed.");
    } catch (err) {
      setError(errorDetail(err, "TinyFish agent run failed."));
    } finally {
      setActing(false);
    }
  }

  const docsHref = safeHttpsHref(plugin.docs_url);

  return (
    <Card letterhead={plugin.enabled} className="flex flex-col justify-between">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-faint">
              <span>{plugin.category}</span>
              <span aria-hidden="true">·</span>
              <span className={plugin.env_configured ? "font-medium text-usd" : "text-ink-soft"}>
                {plugin.env_configured ? "Server key ready" : "Server key missing"}
              </span>
              <span aria-hidden="true">·</span>
              <span className={plugin.enabled ? "font-medium text-seal" : "text-ink-faint"}>
                {plugin.enabled ? "Linked" : "Not linked"}
              </span>
            </div>
            <h2 className="mt-1.5 font-display text-xl text-ink">{plugin.name}</h2>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={saving || syncing || acting}
              onClick={toggleLinked}
              className="whitespace-nowrap shrink-0"
            >
              {plugin.enabled ? "Unlink" : "Link"}
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={saving || syncing || acting}
              onClick={runSync}
              className="whitespace-nowrap shrink-0"
            >
              {syncing ? "Syncing…" : "Sync"}
            </Button>
          </div>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-ink-soft">{plugin.description}</p>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
          <span>
            Server env:{" "}
            <span className="font-mono text-ink-soft">{plugin.required_env_vars.join(", ")}</span>
          </span>
          {docsHref && (
            <>
              <span aria-hidden="true">·</span>
              <a
                href={docsHref}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-usd underline-offset-4 hover:underline"
              >
                API docs
              </a>
            </>
          )}
        </div>

        <form onSubmit={saveConfig} className="mt-5 space-y-3 border-t border-line pt-4">
          {plugin.id === "vercel" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                label="Vercel Project ID"
                placeholder="prj_..."
                value={config.project_id ?? ""}
                onChange={(e) => setConfig((prev) => ({ ...prev, project_id: e.target.value }))}
              />
              <Field
                label="Team ID (optional)"
                placeholder="team_..."
                value={config.team_id ?? ""}
                onChange={(e) => setConfig((prev) => ({ ...prev, team_id: e.target.value }))}
              />
            </div>
          )}

          {plugin.id === "render" && (
            <Field
              label="Render Service ID"
              placeholder="srv-..."
              value={config.service_id ?? ""}
              onChange={(e) => setConfig((prev) => ({ ...prev, service_id: e.target.value }))}
            />
          )}

          {plugin.id === "neon" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                label="Neon Project ID"
                placeholder="bold-thunder-123456"
                value={config.project_id ?? ""}
                onChange={(e) => setConfig((prev) => ({ ...prev, project_id: e.target.value }))}
              />
              <Field
                label="Branch ID (optional)"
                placeholder="br-..."
                value={config.branch_id ?? ""}
                onChange={(e) => setConfig((prev) => ({ ...prev, branch_id: e.target.value }))}
              />
            </div>
          )}

          {plugin.id === "tinyfish" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-ink-faint">Presets:</span>
                {TINYFISH_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        target_url: preset.url,
                        goal: preset.goal,
                      }))
                    }
                    className="whitespace-nowrap shrink-0 rounded border border-line bg-paper px-2.5 py-1 text-xs font-medium text-ink-soft transition hover:border-seal hover:text-ink"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <Field
                label="Target HTTPS URL"
                type="url"
                placeholder="https://www.rbz.co.zw"
                value={config.target_url ?? ""}
                onChange={(e) => setConfig((prev) => ({ ...prev, target_url: e.target.value }))}
              />
              <Field
                label="Extraction goal"
                placeholder="Extract the latest ZiG per USD exchange rate"
                value={config.goal ?? ""}
                onChange={(e) => setConfig((prev) => ({ ...prev, goal: e.target.value }))}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="submit"
              variant="secondary"
              disabled={saving || syncing || acting}
              className="whitespace-nowrap shrink-0"
            >
              {saving ? "Saving…" : "Save target"}
            </Button>

            {plugin.id === "render" && (
              <Button
                type="button"
                variant="secondary"
                disabled={saving || syncing || acting}
                onClick={runRenderDeploy}
                className="whitespace-nowrap shrink-0"
              >
                {acting ? "Queueing…" : "Trigger deploy"}
              </Button>
            )}

            {plugin.id === "tinyfish" && (
              <Button
                type="button"
                variant="primary"
                disabled={saving || syncing || acting}
                onClick={runTinyFish}
                className="whitespace-nowrap shrink-0"
              >
                {acting ? "Running agent…" : "Run web agent"}
              </Button>
            )}
          </div>
        </form>

        <div className="mt-3 space-y-2">
          <ErrorNote>{error}</ErrorNote>
          {notice && !error && (
            <p className="rounded border border-usd/30 bg-usd-soft px-3 py-2 text-xs text-usd">
              {notice}
            </p>
          )}
        </div>
      </div>

      {plugin.last_sync && (
        <div className="mt-5 border-t border-line pt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-medium text-ink">{plugin.last_sync.headline}</p>
            <span className="font-mono text-xs tabular-nums text-ink-faint">
              {formatDateTime(plugin.last_sync.synced_at)}
            </span>
          </div>

          {plugin.last_sync.details.length > 0 && (
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              {plugin.last_sync.details.map((d) => (
                <div key={d.label} className="min-w-0">
                  <dt className="text-ink-faint">{d.label}</dt>
                  <dd className="truncate font-mono tabular-nums text-ink-soft" title={d.value}>
                    {d.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {plugin.last_sync.items.length > 0 && (
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {plugin.last_sync.items.map((item) => {
                const safeUrl = safeHttpsHref(item.url);
                return (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                    <div className="min-w-0">
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block truncate font-medium text-usd hover:underline"
                        >
                          {item.title}
                        </a>
                      ) : (
                        <p className="truncate font-medium text-ink">{item.title}</p>
                      )}
                      {item.subtitle && (
                        <p className="truncate text-ink-faint" title={item.subtitle}>
                          {item.subtitle}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] uppercase tabular-nums text-ink-soft">
                      {item.state}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function IntegrationsContent() {
  const [plugins, setPlugins] = useState<PluginOut[] | null>(() => api.peekPlugins() ?? null);
  const [filter, setFilter] = useState<PluginFilter>("all");
  const [error, setError] = useState("");
  const [syncingAll, setSyncingAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .listPlugins({ force: true })
      .then((data) => {
        if (!cancelled) setPlugins(data);
      })
      .catch((err) => {
        if (!cancelled && !api.peekPlugins()) {
          setError(errorDetail(err, "Couldn't load platform plugins."));
          setPlugins([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function handleUpdated(updated: PluginOut) {
    setPlugins((prev) =>
      prev ? prev.map((p) => (p.id === updated.id ? updated : p)) : [updated]
    );
  }

  async function syncAllLinked() {
    if (!plugins) return;
    const targets = plugins.filter((p) => p.enabled);
    if (targets.length === 0) return;
    setSyncingAll(true);
    setError("");
    try {
      const results = await Promise.all(
        targets.map((p) => api.syncPlugin(p.id as PluginId))
      );
      setPlugins((prev) => {
        if (!prev) return prev;
        const map = new Map(results.map((r) => [r.id, r]));
        return prev.map((p) => map.get(p.id) ?? p);
      });
    } catch (err) {
      setError(errorDetail(err, "One or more plugin syncs failed."));
    } finally {
      setSyncingAll(false);
    }
  }

  const filteredPlugins = useMemo(() => {
    if (!plugins) return [];
    if (filter === "linked") return plugins.filter((p) => p.enabled);
    if (filter === "ready") return plugins.filter((p) => p.env_configured);
    return plugins;
  }, [plugins, filter]);

  const linkedCount = plugins?.filter((p) => p.enabled).length ?? 0;
  const readyCount = plugins?.filter((p) => p.env_configured).length ?? 0;

  return (
    <main className="min-h-screen bg-paper">
      <TopBar />
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        <PageBreadcrumb
          backHref="/dashboard"
          backLabel="Back to dashboard"
          trail={[
            { label: "Dashboard", href: "/dashboard" },
            { label: "Plugins & Integrations" },
          ]}
        />

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Eyebrow>Infrastructure &amp; Automation</Eyebrow>
            <h1 className="mt-1 font-display text-3xl text-ink">
              Platform connector plugins
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-soft">
              Link Twelve C with Vercel (web deployment), Render (FastAPI backend),
              Neon (PostgreSQL branches), and TinyFish (web agent extraction). API
              tokens stay strictly in server environment variables and are never
              entered or exposed in the browser.
            </p>
          </div>

          <Button
            type="button"
            variant="primary"
            disabled={syncingAll || linkedCount === 0}
            onClick={syncAllLinked}
            className="whitespace-nowrap shrink-0"
          >
            {syncingAll ? "Syncing linked…" : "Sync linked plugins"}
          </Button>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-y border-line py-3">
          <div className="flex flex-wrap items-center gap-3 text-xs text-ink-soft font-mono tabular-nums">
            <span>{plugins ? `${plugins.length} plugins` : "4 plugins"}</span>
            <span aria-hidden="true">·</span>
            <span>{linkedCount} linked</span>
            <span aria-hidden="true">·</span>
            <span>{readyCount} with server credentials</span>
          </div>

          <div className="flex items-center gap-1 rounded-md border border-line bg-surface-2 p-1">
            {(
              [
                { value: "all", label: "All" },
                { value: "linked", label: "Linked" },
                { value: "ready", label: "Server key ready" },
              ] as { value: PluginFilter; label: string }[]
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setFilter(opt.value)}
                className={`whitespace-nowrap shrink-0 rounded px-3 py-1.5 text-xs font-medium transition duration-150 ${
                  filter === opt.value
                    ? "bg-seal text-paper"
                    : "text-ink-soft hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <ErrorNote>{error}</ErrorNote>
          {plugins?.some((plugin) => !plugin.state_persistent) && (
            <p className="rounded border border-line bg-surface px-3 py-2 text-xs leading-relaxed text-ink-soft">
              TinyFish runs can be tested in this session, but connector settings and run history
              are temporary until durable PostgreSQL storage is configured for the Vercel connector
              service. Business and tax records continue to use the Phase 2 API.
            </p>
          )}
        </div>

        {plugins === null ? (
          <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-72 animate-pulse rounded-md border border-line bg-surface"
              />
            ))}
          </div>
        ) : filteredPlugins.length === 0 ? (
          <Card className="mt-6">
            <h2 className="font-display text-lg text-ink">No matching plugins</h2>
            <p className="mt-1 text-sm text-ink-soft">
              No plugins match the current filter. Switch back to All to link Vercel,
              Render, Neon, or TinyFish.
            </p>
            <Button
              type="button"
              variant="secondary"
              className="mt-4"
              onClick={() => setFilter("all")}
            >
              Show all plugins
            </Button>
          </Card>
        ) : (
          <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
            {filteredPlugins.map((plugin) => (
              <PluginCard key={plugin.id} plugin={plugin} onUpdated={handleUpdated} />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

export default function IntegrationsPage() {
  return (
    <AuthGuard>
      <IntegrationsContent />
    </AuthGuard>
  );
}
