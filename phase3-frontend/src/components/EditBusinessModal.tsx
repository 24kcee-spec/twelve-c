"use client";

import { useEffect, useMemo, useState } from "react";
import { api, extractApiErrorMessage } from "@/lib/api";
import { Business } from "@/lib/types";
import { getNotice58FixedQpdAmount, resolveTaxpayerTaxRate } from "@/lib/zimraMath";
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

  const requiresYears = [
    "licensed_investor",
    "boot_bot_operator",
    "industrial_park_developer",
    "tourist_development_zone_operator",
    "special_economic_zone_operator",
  ].includes(taxpayerCategory);

  const profileSummary = useMemo(() => {
    const years = yearsInOperation.trim() ? Number(yearsInOperation) : null;
    const exportPct = manufacturingExportPercent.trim()
      ? Number(manufacturingExportPercent)
      : null;
    try {
      if (specialQpdCase === "notice58_unregistered_trade") {
        const fixed = getNotice58FixedQpdAmount(2026, specialQpdCase, false, notice58TradeType);
        return fixed !== null
          ? `Fixed QPD amount: US$${fixed.toLocaleString("en-US")} per quarter (2026 Public Notice 58)`
          : "Select a Public Notice 58 trader category";
      }
      const rate = resolveTaxpayerTaxRate(
        2026,
        taxpayerCategory,
        requiresYears ? years : null,
        taxpayerCategory === "manufacturing_exporter" ? exportPct : null,
        specialQpdCase,
        registeredWithZimra,
        null
      );
      return `Effective income tax rate: ${Number((rate * 100).toFixed(2))}% (+ 3% AIDS levy)`;
    } catch (err) {
      return err instanceof Error ? err.message : null;
    }
  }, [
    taxpayerCategory,
    specialQpdCase,
    registeredWithZimra,
    notice58TradeType,
    yearsInOperation,
    manufacturingExportPercent,
    requiresYears,
  ]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Business name is required.");
      return;
    }

    const parsedRate = Number(defaultExchangeRate);
    if (!defaultExchangeRate.trim() || !Number.isFinite(parsedRate) || !(parsedRate > 0)) {
      setError("Enter a valid default exchange rate greater than zero.");
      return;
    }

    const years = yearsInOperation.trim() ? Number(yearsInOperation) : null;
    const exportPercent = manufacturingExportPercent.trim()
      ? Number(manufacturingExportPercent)
      : null;
    if (
      requiresYears &&
      (!Number.isInteger(years) || years === null || years < 1 || years > 100)
    ) {
      setError("Enter the number of completed years in operation for this taxpayer category.");
      return;
    }
    if (
      taxpayerCategory === "manufacturing_exporter" &&
      (exportPercent === null ||
        !Number.isFinite(exportPercent) ||
        exportPercent < 0 ||
        exportPercent > 100)
    ) {
      setError("Enter the percentage of the manufacturer's output exported (0–100).");
      return;
    }
    if (specialQpdCase === "notice58_unregistered_trade" && !notice58TradeType) {
      setError("Select the matching Public Notice 58 trader category.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const updated = await api.updateBusiness(business.id, {
        name: trimmedName,
        default_exchange_rate: parsedRate,
        taxpayer_category: taxpayerCategory,
        special_qpd_case: specialQpdCase,
        registered_with_zimra:
          specialQpdCase === "notice58_unregistered_trade" ? false : registeredWithZimra,
        notice58_trade_type:
          specialQpdCase === "notice58_unregistered_trade" ? notice58TradeType : null,
        years_in_operation: requiresYears ? years : null,
        manufacturing_export_percent:
          taxpayerCategory === "manufacturing_exporter" ? exportPercent : null,
      });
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
            <option value="company_or_trust">Company or trust — 25%</option>
            <option value="individual_trade">Individual trade — 25%</option>
            <option value="pension_fund">Pension fund — 15%</option>
            <option value="licensed_investor">
              Licensed investor — 0% first five years, then 25%
            </option>
            <option value="special_mining_lease">Holder of a special mining lease — 15%</option>
            <option value="mining_company_or_trust">
              Company or trust with mining income — 25%
            </option>
            <option value="boot_bot_operator">
              Approved BOOT/BOT arrangement — 0% then 15% then reviewed rate
            </option>
            <option value="industrial_park_developer">
              Industrial park developer — 0% first five years, then 25%
            </option>
            <option value="tourist_development_zone_operator">
              Approved tourist development zone operator — 0% first five years, then 25%
            </option>
            <option value="manufacturing_exporter">
              Manufacturing exporter — export-linked rate
            </option>
            <option value="special_economic_zone_operator">
              Special economic zone operator — 0% first five years, then 15%
            </option>
          </select>
        </div>
        {requiresYears && (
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
            <option value="standard">Standard self-assessment QPD</option>
            <option value="migrated_transport_operator">
              Migrated transport operator — self-assessment
            </option>
            <option value="migrated_professional">
              Migrated professional — self-assessment
            </option>
            <option value="notice58_unregistered_trade">
              Public Notice 58 — unregistered trader fixed quarterly amount
            </option>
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
              <option value="spare_parts_dealer">
                Spare parts dealer — US$9,000 per QPD
              </option>
              <option value="car_dealer">Car dealer — US$15,000 per QPD</option>
              <option value="groceries_kitchenware_merchandiser">
                Groceries / kitchenware merchandiser — US$9,000 per QPD
              </option>
              <option value="fabric_merchandiser">
                Fabric merchandiser — US$12,000 per QPD
              </option>
              <option value="clothing_merchandiser_or_boutique">
                Clothing merchandiser / boutique — US$12,000 per QPD
              </option>
              <option value="hardware_operator">
                Hardware operator — US$15,000 per QPD
              </option>
              <option value="tourism_lodge">Lodge — US$5,000 per QPD</option>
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
