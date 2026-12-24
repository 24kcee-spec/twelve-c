"""Read-only preflight audit for monetary Float/DOUBLE PRECISION columns.

Prints row counts, raw vs. ROUND(..., 2) sums, and any rows whose stored
floating-point value differs from 2-decimal precision by > 0.0001 so a future
NUMERIC(14,2) migration can be verified safely before altering live columns.

Usage:
    DATABASE_URL=postgresql://... python scripts/audit_monetary_precision.py
"""
from __future__ import annotations

import os
import sys

from sqlalchemy import create_engine, text

CHECKS = [
    ("qpd_payments", "amount"),
    ("qpd_calculations", "actual_usd_paid"),
    ("qpd_calculations", "actual_zig_paid"),
    ("monthly_income_entries", "usd_amount"),
    ("monthly_income_entries", "zig_amount"),
    ("capital_assets", "cost_usd"),
    ("capital_assets", "cost_zig"),
]


def _sync_url(raw: str) -> str:
    if raw.startswith("postgresql+asyncpg://"):
        return "postgresql://" + raw[len("postgresql+asyncpg://") :]
    if raw.startswith("postgresql+psycopg://"):
        return "postgresql://" + raw[len("postgresql+psycopg://") :]
    if raw.startswith("postgres://"):
        return "postgresql://" + raw[len("postgres://") :]
    if raw.startswith("sqlite+aiosqlite://"):
        return "sqlite://" + raw[len("sqlite+aiosqlite://") :]
    return raw


def main() -> int:
    raw_url = (os.getenv("DATABASE_URL_SYNC") or os.getenv("DATABASE_URL") or "").strip()
    if not raw_url:
        print("Set DATABASE_URL (or DATABASE_URL_SYNC) to run this read-only audit.", file=sys.stderr)
        return 2

    engine = create_engine(_sync_url(raw_url))
    with engine.connect() as conn:
        for table, col in CHECKS:
            sql = text(
                f"SELECT "
                f"COUNT({col}) AS non_null_rows, "
                f"COALESCE(SUM({col}), 0) AS raw_sum, "
                f"COALESCE(SUM(ROUND(CAST({col} AS NUMERIC), 2)), 0) AS rounded_sum, "
                f"COALESCE(SUM(CASE WHEN ABS({col} - ROUND(CAST({col} AS NUMERIC), 2)) > 0.0001 THEN 1 ELSE 0 END), 0) AS drift_rows "
                f"FROM {table}"
            )
            try:
                row = conn.execute(sql).mappings().one()
            except Exception as exc:  # pragma: no cover - table may not exist in older DB
                print(f"[skip] {table}.{col}: {exc}")
                continue
            diff = float(row["raw_sum"]) - float(row["rounded_sum"])
            print(
                f"{table}.{col}: rows={row['non_null_rows']} "
                f"raw_sum={row['raw_sum']:.6f} rounded_sum={row['rounded_sum']:.2f} "
                f"diff={diff:.6f} drift_rows={row['drift_rows']}"
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
