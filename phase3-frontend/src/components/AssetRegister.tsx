"use client";

import { api } from "@/lib/api";
import { ApiError, CapitalAssetOut } from "@/lib/types";
import { money } from "@/lib/format";
import { getTaxRules } from "@/lib/zimraMath";
import { useEffect, useState } from "react";
import { Button, Field, TrashIcon } from "./ui";

function parseCostDraft(raw: string): { valid: boolean; value: number } {
  const trimmed = raw.trim();
  if (trimmed === "") return { valid: true, value: 0 };
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return { valid: false, value: 0 };
  return { valid: true, value: n };
}

/**
 * Collapsible capital asset register for one business. Assets persist
 * across tax years (acquired once, claimed against year after year), so
 * this lives independently of any single calculation - `taxYear` just
 * controls which year's allowance total is displayed and offered up via
 * `onApply`. Nothing is written into the calculation automatically; see
 * capital_allowances.py's module docstring for why.
 */
export function AssetRegister({
  businessId,
  taxYear,
  onApply,
}: {
  businessId: string;
  taxYear: number;
  onApply: (usd: number, zig: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [assets, setAssets] = useState<CapitalAssetOut[]>(
    () => api.peekAssets(businessId) ?? []
  );
  const [totals, setTotals] = useState<{ usd: number; zig: number } | null>(() => {
    const cached = api.peekAllowanceTotals(businessId, taxYear);
    return cached ? { usd: cached.total_allowance_usd, zig: cached.total_allowance_zig } : null;
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [description, setDescription] = useState("");
  const [costUsdDraft, setCostUsdDraft] = useState("");
  const [costZigDraft, setCostZigDraft] = useState("");
  const [yearAcquiredInput, setYearAcquiredInput] = useState(String(taxYear));
  const [electSia, setElectSia] = useState(false);
  const [saving, setSaving] = useState(false);

  async function refresh(forceAfterMutation = false) {
    const cachedAssets = api.peekAssets(businessId);
    const cachedAllowance = api.peekAllowanceTotals(businessId, taxYear);
    const hasWarm = Boolean(cachedAssets && cachedAllowance);

    if (cachedAssets) setAssets(cachedAssets);
    if (cachedAllowance) {
      setTotals({
        usd: cachedAllowance.total_allowance_usd,
        zig: cachedAllowance.total_allowance_zig,
      });
    }

    setLoading(!hasWarm && !forceAfterMutation);
    setError(null);
    try {
      const [assetList, allowance] = await Promise.all([
        api.listAssets(businessId, { force: hasWarm || forceAfterMutation }),
        api.getAllowanceTotals(businessId, taxYear, { force: hasWarm || forceAfterMutation }),
      ]);
      setAssets(assetList);
      setTotals({ usd: allowance.total_allowance_usd, zig: allowance.total_allowance_zig });
    } catch {
      if (!hasWarm) setError("Couldn't load the asset register.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) {
      try {
        getTaxRules(taxYear);
        void refresh();
      } catch {
        setTotals(null);
        setError("Enter a valid tax year between 2000 and 2100 to load the asset register.");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, businessId, taxYear]);

  async function handleAdd() {
    if (!description.trim()) return;
    const parsedYear = parseInt(yearAcquiredInput, 10);
    if (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
      setError("Year acquired must be between 2000 and 2100.");
      return;
    }
    const parsedUsd = parseCostDraft(costUsdDraft);
    const parsedZig = parseCostDraft(costZigDraft);
    if (!parsedUsd.valid || !parsedZig.valid) {
      setError("Asset costs must be valid numbers of 0 or greater.");
      return;
    }
    if (parsedUsd.value === 0 && parsedZig.value === 0) {
      setError("Enter a USD or ZiG asset cost.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.createAsset(businessId, {
        description: description.trim(),
        category: "machinery_other",
        cost_usd: parsedUsd.value,
        cost_zig: parsedZig.value,
        year_acquired: parsedYear,
        elect_sia: electSia,
      });
      setDescription("");
      setCostUsdDraft("");
      setCostZigDraft("");
      setYearAcquiredInput(String(taxYear));
      setElectSia(false);
      setShowForm(false);
      await refresh(true);
    } catch (err) {
      setError(
        err instanceof ApiError && typeof err.detail === "string"
          ? err.detail
          : "Couldn't save that asset."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(assetId: string) {
    try {
      await api.deleteAsset(businessId, assetId);
      await refresh(true);
    } catch (err) {
      setError(
        err instanceof ApiError && typeof err.detail === "string"
          ? err.detail
          : "Couldn't remove that asset."
      );
    }
  }

  return (
    <div className="rounded border border-line px-3 py-2">
      <button
        type="button"
        onClick={() => setOpen((s) => !s)}
        className="flex w-full items-center justify-between text-left text-sm font-medium text-ink-soft"
      >
        <span>
          Asset register
          <span className="ml-2 font-mono text-xs font-normal text-ink-faint">SIA only</span>
        </span>
        <span className="text-ink-faint">{open ? "Hide" : "Manage"}</span>
      </button>

      {open && (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          <p className="text-xs text-ink-faint">
            This register calculates Special Initial Allowance (SIA) only for qualifying new assets
            at 25% per year for up to four years. For non-SIA assets, enter the wear-and-tear amount
            supported by ZIMRA or your tax practitioner directly in Capital allowances.
          </p>

          {loading && <p className="text-xs text-ink-faint">Loading register...</p>}
          {error && <p className="text-xs text-danger">{error}</p>}

          {!loading && assets.length > 0 && (
            <>
              <div className="space-y-2 sm:hidden">
                {assets.map((a) => (
                  <div key={a.id} className="rounded border border-line bg-paper/40 p-2.5 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{a.description}</p>
                        <p className="text-xs text-ink-faint">
                          {a.year_acquired}{a.elect_sia ? " · SIA elected" : " · manual allowance"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDelete(a.id)}
                        className="shrink-0 p-1 text-ink-faint hover:text-danger"
                        aria-label={`Remove ${a.description}`}
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 border-t border-line/60 pt-2 font-mono text-xs tabular-nums">
                      <div>
                        <span className="block text-[10px] text-ink-faint">Cost (USD)</span>
                        <span className="text-usd">{a.cost_usd > 0 ? money(a.cost_usd, "USD") : "\u2014"}</span>
                      </div>
                      <div className="text-right">
                        <span className="block text-[10px] text-ink-faint">Cost (ZiG)</span>
                        <span className="text-zig">{a.cost_zig > 0 ? money(a.cost_zig, "ZIG") : "\u2014"}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden overflow-x-auto rounded border border-line sm:block">
                <table className="w-full min-w-[420px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-ink-faint">
                      <th className="py-1.5 pl-2 pr-3 font-medium">Asset</th>
                      <th className="py-1.5 pr-3 text-right font-medium">Cost (USD)</th>
                      <th className="py-1.5 pr-3 text-right font-medium">Cost (ZiG)</th>
                      <th className="py-1.5 pr-2 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {assets.map((a) => (
                      <tr key={a.id} className="border-b border-line last:border-b-0">
                        <td className="min-w-0 py-1.5 pl-2 pr-3">
                          <p className="truncate text-ink">{a.description}</p>
                          <p className="truncate text-xs text-ink-faint">
                            {a.year_acquired}{a.elect_sia ? " - SIA elected" : " - manual allowance"}
                          </p>
                        </td>
                        <td className="py-1.5 pr-3 text-right font-mono text-xs tabular-nums text-usd">
                          {a.cost_usd > 0 ? money(a.cost_usd, "USD") : "\u2014"}
                        </td>
                        <td className="py-1.5 pr-3 text-right font-mono text-xs tabular-nums text-zig">
                          {a.cost_zig > 0 ? money(a.cost_zig, "ZIG") : "\u2014"}
                        </td>
                        <td className="py-1.5 pr-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleDelete(a.id)}
                            className="text-ink-faint hover:text-danger"
                            aria-label={`Remove ${a.description}`}
                          >
                            <TrashIcon className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {!loading && assets.length === 0 && (
            <p className="text-xs text-ink-faint">No assets on the register yet.</p>
          )}

          {totals && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-surface-soft px-2 py-1.5 text-sm">
              <span className="text-ink-soft">SIA for {taxYear}</span>
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs tabular-nums text-usd">{money(totals.usd, "USD")}</span>
                <span className="font-mono text-xs tabular-nums text-zig">{money(totals.zig, "ZIG")}</span>
                <Button
                  type="button"
                  variant="secondary"
                  className="px-2 py-1 text-xs"
                  onClick={() => onApply(totals.usd, totals.zig)}
                  disabled={totals.usd === 0 && totals.zig === 0}
                >
                  Apply SIA
                </Button>
              </div>
            </div>
          )}

          {!showForm ? (
            <button
              type="button"
              onClick={() => setShowForm(true)}
              className="text-xs font-medium text-usd hover:underline"
            >
              + Add asset
            </button>
          ) : (
            <div className="space-y-2 rounded border border-line p-2">
              <Field
                label="Description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Delivery van"
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Field
                  label="Cost (USD)"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={costUsdDraft}
                  onChange={(e) => {
                    setCostUsdDraft(e.target.value);
                    setError(null);
                  }}
                />
                <Field
                  label="Cost (ZiG)"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={costZigDraft}
                  onChange={(e) => {
                    setCostZigDraft(e.target.value);
                    setError(null);
                  }}
                />
              </div>
              <Field
                label="Year acquired"
                type="number"
                min={2000}
                max={2100}
                value={yearAcquiredInput}
                onChange={(e) => setYearAcquiredInput(e.target.value)}
              />
              <label className="flex items-center gap-2 text-sm text-ink-soft">
                <input type="checkbox" checked={electSia} onChange={(e) => setElectSia(e.target.checked)} />
                This asset qualifies for SIA and the election was made in the year it was acquired
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  className="px-2 py-1 text-xs"
                  onClick={() => {
                    setShowForm(false);
                    setError(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="px-2 py-1 text-xs"
                  onClick={handleAdd}
                  disabled={saving || !description.trim()}
                >
                  {saving ? "Saving..." : "Save asset"}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}