"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { ApiError, Business } from "@/lib/types";

export function useBusinessData(businessId: string) {
  const [business, setBusiness] = useState<Business | null>(() => api.peekBusiness(businessId) ?? null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(() => !api.peekBusiness(businessId));

  useEffect(() => {
    let cancelled = false;
    const cached = api.peekBusiness(businessId);
    if (cached) {
      setBusiness(cached);
      setLoading(false);
    } else {
      setBusiness(null);
      setLoading(true);
    }
    setError("");

    api
      .getBusiness(businessId, { force: Boolean(cached) })
      .then((b) => {
        if (!cancelled) setBusiness(b);
      })
      .catch((err) => {
        if (!cancelled && !cached) {
          setError(
            err instanceof ApiError && typeof err.detail === "string"
              ? err.detail
              : "Couldn't load this business."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [businessId]);

  return { business, error, loading };
}