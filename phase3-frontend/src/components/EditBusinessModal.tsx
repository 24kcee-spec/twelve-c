"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { computeEffectiveTaxRatePct } from "@/lib/qpdPreview";
import { ApiError, Business } from "@/lib/types";
import { Button, ErrorNote, Field, Modal } from "@/components/ui";

export function EditBusinessModal({
  business,
  open,
  onClose,
  onSaved,
}: {
  business: Business;
  open: boolean;
  onClose: () => void;
  onSaved: (updated: Business) => void;
}) {
  const [name, setName] = useState(business.name);
  const [exchangeRate, setExchangeRate] = useState(String(business.default_exchange_rate));
  const [taxRatePct, setTaxRatePct] = useState(String(Number((business.default_tax_rate * 100).toFixed(4))));
  const [aidsLevyPct, setAidsLevyPct] = useState(
    String(Number((business.default_aids_levy_rate * 100).toFixed(4)))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(business.name);
    setExchangeRate(String(business.default_exchange_rate));
    setTaxRatePct(String(Number((business.default_tax_rate * 100).toFixed(4))));
    setAidsLevyPct(String(Number((business.default_aids_levy_rate * 100).toFixed(4))));
    setError("");
  }, [open, business]);

  const parsedRate = parseFloat(exchangeRate);
  const parsedTax = parseFloat(taxRatePct);
  const parsedLevy = parseFloat(aidsLevyPct);
  const effectivePct =
    Number.isFinite(parsedTax) && Number.isFinite(parsedLevy)
      ? computeEffectiveTaxRatePct(parsedTax, parsedLevy)
      : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Business name is required.");
      return;
    }
    if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
      setError("Exchange rate must be greater than zero.");
      return;
    }
    if (!Number.isFinite(parsedTax) || parsedTax < 0 || parsedTax > 100) {
      setError("Tax rate must be between 0% and 100%.");
      return;
    }
    if (!Number.isFinite(parsedLevy) || parsedLevy < 0 || parsedLevy > 100) {
      setError("AIDS levy must be between 0% and 100%.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const updated = await api.updateBusiness(business.id, {
        name: trimmedName,
        default_exchange_rate: parsedRate,
        default_tax_rate: parsedTax / 100,
        default_aids_levy_rate: parsedLevy / 100,
      });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError && typeof err.detail === "string"
          ? err.detail
          : "Couldn't save those defaults. Check the values and try again."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Edit business defaults">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field
          label="Business name"
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field
            label="Exchange rate"
            type="number"
            step="0.01"
            min="0.01"
            required
            hint="ZiG per USD"
            value={exchangeRate}
            onChange={(e) => setExchangeRate(e.target.value)}
          />
          <Field
            label="Tax rate %"
            type="number"
            step="0.01"
            min="0"
            max="100"
            required
            hint="e.g. 25"
            value={taxRatePct}
            onChange={(e) => setTaxRatePct(e.target.value)}
          />
          <Field
            label="AIDS levy %"
            type="number"
            step="0.01"
            min="0"
            max="100"
            required
            hint="e.g. 3"
            value={aidsLevyPct}
            onChange={(e) => setAidsLevyPct(e.target.value)}
          />
        </div>

        <div className="rounded-md border border-line bg-surface-2/60 px-3 py-2 text-xs text-ink-soft">
          <div className="flex items-center justify-between">
            <span>Effective combined tax rate</span>
            <span className="font-mono font-semibold tabular-nums text-ink">
              {effectivePct !== null ? `${effectivePct.toFixed(2)}%` : "—"}
            </span>
          </div>
          <p className="mt-1 text-ink-faint">
            Applies to future calculations. Existing saved calculations stay as filed unless revised.
          </p>
        </div>

        <ErrorNote>{error}</ErrorNote>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
