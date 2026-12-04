"use client";

import { useEffect, useMemo, useState } from "react";
import { api, extractApiErrorMessage } from "@/lib/api";
import {
  describeBusinessProfileSummary,
  getTaxpayerClassificationWarning,
  NOTICE58_TRADE_OPTIONS,
  requiresYearsInOperation,
  SPECIAL_QPD_CASE_OPTIONS,
  TAXPAYER_CATEGORY_OPTIONS,
  validateBusinessProfileDraft,
} from "@/lib/businessProfile";
import { Business } from "@/lib/types";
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
  const [defaultExchangeRate, setDefaultExchangeRate] = useState(
    business.default_exchange_rate?.toString() ?? "26.8"
  );
  const [taxpayerCategory, setTaxpayerCategory] = useState<Business["taxpayer_category"]>(
    business.taxpayer_category ?? "company_or_trust"
  );
  const [specialQpdCase, setSpecialQpdCase] = useState<Business["special_qpd_case"]>(
    business.special_qpd_case ?? "standard"
  );
  const [registeredWithZimra, setRegisteredWithZimra] = useState(
    business.registered_with_zimra ?? true
  );
  const [notice58TradeType, setNotice58TradeType] = useState(business.notice58_trade_type ?? "");
  const [yearsInOperation, setYearsInOperation] = useState(
    business.years_in_operation?.toString() ?? ""
  );
  const [manufacturingExportPercent, setManufacturingExportPercent] = useState(
    business.manufacturing_export_percent?.toString() ?? ""
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(business.name);
    setDefaultExchangeRate(business.default_exchange_rate?.toString() ?? "26.8");
    setTaxpayerCategory(business.taxpayer_category ?? "company_or_trust");
    setSpecialQpdCase(business.special_qpd_case ?? "standard");
    setRegisteredWithZimra(business.registered_with_zimra ?? true);
    setNotice58TradeType(business.notice58_trade_type ?? "");
    setYearsInOperation(business.years_in_operation?.toString() ?? "");
    setManufacturingExportPercent(business.manufacturing_export_percent?.toString() ?? "");
    setError("");
  }, [open, business]);

  const needsYears = requiresYearsInOperation(taxpayerCategory);

  const profileSummary = useMemo(
    () =>
      describeBusinessProfileSummary({
        taxpayerCategory,
        specialQpdCase,
        registeredWithZimra,
        notice58TradeType,
        yearsInOperation,
        manufacturingExportPercent,
      }),
    [
      taxpayerCategory,
      specialQpdCase,
      registeredWithZimra,
      notice58TradeType,
      yearsInOperation,
      manufacturingExportPercent,
    ]
  );

  const classificationWarning = useMemo(() => {
    const parsedYears = yearsInOperation.trim() ? Number(yearsInOperation) : null;
    const parsedExportPct = manufacturingExportPercent.trim() ? Number(manufacturingExportPercent) : null;
    return getTaxpayerClassificationWarning({
      taxpayerCategory,
      specialQpdCase,
      registeredWithZimra,
      yearsInOperation: Number.isFinite(parsedYears) ? parsedYears : null,
      manufacturingExportPercent: Number.isFinite(parsedExportPct) ? parsedExportPct : null,
    });
  }, [
    taxpayerCategory,
    specialQpdCase,
    registeredWithZimra,
    yearsInOperation,
    manufacturingExportPercent,
  ]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const validation = validateBusinessProfileDraft({
      name,
      defaultExchangeRate,
      taxpayerCategory,
      specialQpdCase,
      registeredWithZimra,
      notice58TradeType,
      yearsInOperation,
      manufacturingExportPercent,
    });
    if (!validation.ok) {
      setError(validation.error);
      return;
    }

    setSaving(true);
    setError("");
    try {
      const updated = await api.updateBusiness(business.id, validation.payload);
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(extractApiErrorMessage(err, "Couldn't save the business profile. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Edit business">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field
          label="Business name"
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Field
          label="Default exchange rate (ZiG per USD)"
          type="number"
          step="0.0001"
          min="0.0001"
          required
          hint="Pre-fills new QPD calculations for this business."
          value={defaultExchangeRate}
          onChange={(e) => setDefaultExchangeRate(e.target.value)}
        />
        <div className="space-y-2">
          <label
            htmlFor="edit-taxpayer-category"
            className="block text-sm font-medium text-ink-soft"
          >
            Taxpayer classification
          </label>
          <select
            id="edit-taxpayer-category"
            value={taxpayerCategory}
            onChange={(e) =>
              setTaxpayerCategory(e.target.value as Business["taxpayer_category"])
            }
            className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
          >
            {TAXPAYER_CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        {needsYears && (
          <Field
            label="Completed years in operation"
            type="number"
            min={1}
            max={100}
            step={1}
            required
            value={yearsInOperation}
            onChange={(e) => setYearsInOperation(e.target.value)}
          />
        )}
        {taxpayerCategory === "manufacturing_exporter" && (
          <Field
            label="Percentage of manufacturing output exported"
            type="number"
            min={0}
            max={100}
            step={0.01}
            required
            value={manufacturingExportPercent}
            onChange={(e) => setManufacturingExportPercent(e.target.value)}
          />
        )}
        <div className="space-y-2">
          <label
            htmlFor="edit-special-qpd-case"
            className="block text-sm font-medium text-ink-soft"
          >
            QPD treatment
          </label>
          <select
            id="edit-special-qpd-case"
            value={specialQpdCase}
            onChange={(e) => {
              const nextCase = e.target.value as Business["special_qpd_case"];
              setSpecialQpdCase(nextCase);
              if (nextCase === "notice58_unregistered_trade") {
                setRegisteredWithZimra(false);
              } else {
                setNotice58TradeType("");
                if (specialQpdCase === "notice58_unregistered_trade") {
                  setRegisteredWithZimra(true);
                }
              }
            }}
            className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
          >
            {SPECIAL_QPD_CASE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        {specialQpdCase === "notice58_unregistered_trade" ? (
          <div className="space-y-2">
            <label
              htmlFor="edit-notice58-trade-type"
              className="block text-sm font-medium text-ink-soft"
            >
              Notice 58 trader category
            </label>
            <select
              id="edit-notice58-trade-type"
              value={notice58TradeType}
              onChange={(e) => setNotice58TradeType(e.target.value)}
              className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
            >
              <option value="">Select category</option>
              {NOTICE58_TRADE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-ink-faint">
              This is a fixed amount due at each QPD and applies only if the trader has not
              applied for or obtained ZIMRA registration by that QPD due date.
            </p>
          </div>
        ) : (
          <label className="flex items-start gap-2 text-sm text-ink-soft">
            <input
              type="checkbox"
              checked={registeredWithZimra}
              onChange={(e) => setRegisteredWithZimra(e.target.checked)}
              className="mt-1"
            />
            <span>Registered with or applied for ZIMRA registration</span>
          </label>
        )}

        {profileSummary && (
          <p className="rounded border border-line bg-paper px-3 py-2 text-xs text-ink-soft">
            {profileSummary}
          </p>
        )}

        {classificationWarning && (
          <div
            className={`rounded border px-3 py-2 text-xs ${
              classificationWarning.level === "warning"
                ? "border-zig/40 bg-zig-soft text-ink"
                : "border-line bg-surface-2 text-ink-soft"
            }`}
          >
            <span className="font-semibold">Requires confirmation: </span>
            {classificationWarning.message}
          </div>
        )}

        <p className="rounded border border-line bg-surface-2/60 px-3 py-2 text-xs leading-relaxed text-ink-faint">
          Changes to taxpayer classification, Notice 58 status, or the default exchange rate apply forward to future QPD calculations. Saved calculations keep their recorded rates unless you open a quarter and choose <span className="font-medium text-ink-soft">Revise QPD</span>.
        </p>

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
