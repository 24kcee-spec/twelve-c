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
  const [exchangeRate, setExchangeRate] = useState(String(business.default_exchange_rate));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(business.name);
    setExchangeRate(String(business.default_exchange_rate));
    setError("");
  }, [open, business]);

  const parsedRate = parseFloat(exchangeRate);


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
    setSaving(true);
    setError("");
    try {
      const updated = await api.updateBusiness(business.id, {
        name: trimmedName,
        default_exchange_rate: parsedRate,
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
        <Field
          label="Default exchange rate"
          type="number"
          step="0.01"
          min="0.01"
          required
          hint="ZiG per USD"
          value={exchangeRate}
          onChange={(e) => setExchangeRate(e.target.value)}
        />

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
