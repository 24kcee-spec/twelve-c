"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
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
  const [taxpayerCategory, setTaxpayerCategory] = useState<Business["taxpayer_category"]>(business.taxpayer_category ?? "company_or_trust");
  const [specialQpdCase, setSpecialQpdCase] = useState<Business["special_qpd_case"]>(business.special_qpd_case ?? "standard");
  const [registeredWithZimra, setRegisteredWithZimra] = useState(business.registered_with_zimra ?? true);
  const [notice58TradeType, setNotice58TradeType] = useState(business.notice58_trade_type ?? "");
  const [yearsInOperation, setYearsInOperation] = useState(business.years_in_operation?.toString() ?? "");
  const [manufacturingExportPercent, setManufacturingExportPercent] = useState(business.manufacturing_export_percent?.toString() ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(business.name);
    setTaxpayerCategory(business.taxpayer_category ?? "company_or_trust");
    setSpecialQpdCase(business.special_qpd_case ?? "standard");
    setRegisteredWithZimra(business.registered_with_zimra ?? true);
    setNotice58TradeType(business.notice58_trade_type ?? "");
    setYearsInOperation(business.years_in_operation?.toString() ?? "");
    setManufacturingExportPercent(business.manufacturing_export_percent?.toString() ?? "");
    setError("");
  }, [open, business]);


  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Business name is required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const requiresYears = ["licensed_investor", "boot_bot_operator", "industrial_park_developer", "tourist_development_zone_operator", "special_economic_zone_operator"].includes(taxpayerCategory);
      const years = yearsInOperation.trim() ? Number(yearsInOperation) : null;
      const exportPercent = manufacturingExportPercent.trim() ? Number(manufacturingExportPercent) : null;
      if (requiresYears && (!Number.isInteger(years) || years === null || years < 1 || years > 100)) {
        setError("Enter the number of completed years in operation for this taxpayer category.");
        return;
      }
      if (taxpayerCategory === "manufacturing_exporter" && (exportPercent === null || !Number.isFinite(exportPercent) || exportPercent < 0 || exportPercent > 100)) {
        setError("Enter the percentage of the manufacturer's output exported (0–100).");
        return;
      }
      if (specialQpdCase === "notice58_unregistered_trade" && !notice58TradeType) {
        setError("Select the matching Public Notice 58 trader category.");
        return;
      }
      const updated = await api.updateBusiness(business.id, {
        name: trimmedName,
        taxpayer_category: taxpayerCategory,
        special_qpd_case: specialQpdCase,
        registered_with_zimra: specialQpdCase === "notice58_unregistered_trade" ? false : registeredWithZimra,
        notice58_trade_type: specialQpdCase === "notice58_unregistered_trade" ? notice58TradeType : null,
        years_in_operation: requiresYears ? years : null,
        manufacturing_export_percent: taxpayerCategory === "manufacturing_exporter" ? exportPercent : null,
      });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError && typeof err.detail === "string"
          ? err.detail
          : "Couldn't save the business profile. Try again."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Edit business">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Business name" type="text" required value={name} onChange={(e) => setName(e.target.value)} />
<div className="space-y-2">
  <label className="block text-sm font-medium text-ink-soft">Taxpayer classification</label>
  <select value={taxpayerCategory} onChange={(e) => setTaxpayerCategory(e.target.value as Business["taxpayer_category"])} className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink">
    <option value="company_or_trust">Company or trust — 25%</option>
    <option value="individual_trade">Individual trade — 25%</option>
    <option value="pension_fund">Pension fund — 15%</option>
    <option value="licensed_investor">Licensed investor — 0% first five years, then 25%</option>
    <option value="special_mining_lease">Holder of a special mining lease — 15%</option>
    <option value="mining_company_or_trust">Company or trust with mining income — 25%</option>
    <option value="boot_bot_operator">Approved BOOT/BOT arrangement — 0% then 15% then ordinary rate</option>
    <option value="industrial_park_developer">Industrial park developer — 0% first five years, then 25%</option>
    <option value="tourist_development_zone_operator">Approved tourist development zone operator — 0% first five years, then 25%</option>
    <option value="manufacturing_exporter">Manufacturing exporter — export-linked rate</option>
    <option value="special_economic_zone_operator">Special economic zone operator — 0% first five years, then 15%</option>
    <option value="bkpo_service">Business / knowledge process outsourcing service — 15%</option>
  </select>
</div>
{["licensed_investor", "boot_bot_operator", "industrial_park_developer", "tourist_development_zone_operator", "special_economic_zone_operator"].includes(taxpayerCategory) && <Field label="Completed years in operation" type="number" min={1} max={100} step={1} required value={yearsInOperation} onChange={(e) => setYearsInOperation(e.target.value)} /> }
{taxpayerCategory === "manufacturing_exporter" && <Field label="Percentage of manufacturing output exported" type="number" min={0} max={100} step={0.01} required value={manufacturingExportPercent} onChange={(e) => setManufacturingExportPercent(e.target.value)} /> }
<div className="space-y-2">
  <label className="block text-sm font-medium text-ink-soft">QPD treatment</label>
  <select value={specialQpdCase} onChange={(e) => setSpecialQpdCase(e.target.value as Business["special_qpd_case"])} className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink">
    <option value="standard">Standard self-assessment QPD</option>
    <option value="migrated_transport_operator">Migrated transport operator — self-assessment</option>
    <option value="migrated_professional">Migrated professional — self-assessment</option>
    <option value="notice58_unregistered_trade">Public Notice 58 — unregistered trader fixed quarterly amount</option>
  </select>
</div>
{specialQpdCase === "notice58_unregistered_trade" ? (
  <div className="space-y-2">
    <label className="block text-sm font-medium text-ink-soft">Notice 58 trader category</label>
    <select value={notice58TradeType} onChange={(e) => setNotice58TradeType(e.target.value)} className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink">
      <option value="">Select category</option>
      <option value="spare_parts_dealer">Spare parts dealer — US$9,000 per QPD</option>
      <option value="car_dealer">Car dealer — US$15,000 per QPD</option>
      <option value="groceries_kitchenware_merchandiser">Groceries / kitchenware merchandiser — US$9,000 per QPD</option>
      <option value="fabric_merchandiser">Fabric merchandiser — US$12,000 per QPD</option>
      <option value="clothing_merchandiser_or_boutique">Clothing merchandiser / boutique — US$12,000 per QPD</option>
      <option value="hardware_operator">Hardware operator — US$15,000 per QPD</option>
      <option value="tourism_lodge">Lodge — US$5,000 per QPD</option>
    </select>
    <p className="text-xs text-ink-faint">This is a fixed amount due at each QPD and applies only if the trader has not applied for or obtained ZIMRA registration by that QPD due date.</p>
  </div>
) : (
  <label className="flex items-start gap-2 text-sm text-ink-soft">
    <input type="checkbox" checked={registeredWithZimra} onChange={(e) => setRegisteredWithZimra(e.target.checked)} className="mt-1" />
    <span>Registered with or applied for ZIMRA registration</span>
  </label>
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
