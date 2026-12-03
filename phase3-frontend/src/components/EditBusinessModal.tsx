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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(business.name);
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
      const updated = await api.updateBusiness(business.id, { name: trimmedName });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError && typeof err.detail === "string"
          ? err.detail
          : "Couldn't save the business name. Try again."
      );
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
