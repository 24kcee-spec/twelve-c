"""add payment idempotency, lineage, inferred-date flag, voided_at, and single active quarter constraint

Revision ID: f1a2b3c4d5e6
Revises: c8d1f3a5e2b1
Create Date: 2026-12-10
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f1a2b3c4d5e6"
down_revision: Union[str, Sequence[str], None] = "c8d1f3a5e2b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "qpd_calculations",
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
    )

    with op.batch_alter_table("qpd_payments") as batch_op:
        batch_op.add_column(sa.Column("idempotency_key", sa.String(length=128), nullable=True))
        batch_op.add_column(sa.Column("source_payment_id", sa.Uuid(), nullable=True))
        batch_op.add_column(
            sa.Column("is_date_inferred", sa.Boolean(), server_default=sa.false(), nullable=False)
        )
        batch_op.create_foreign_key(
            "fk_qpd_payments_source_payment_id",
            "qpd_payments",
            ["source_payment_id"],
            ["id"],
            ondelete="SET NULL",
        )

    bind = op.get_bind()

    # Mark legacy backfilled payment dates as inferred so users can distinguish
    # confirmation-derived dates from explicit bank/TaRMS remittance dates.
    bind.execute(
        sa.text(
            "UPDATE qpd_payments SET is_date_inferred = :true_val "
            "WHERE reference IN ('Migrated confirmed payment', 'Carried forward from superseded calculation')"
        ),
        {"true_val": True},
    )

    # Deduplicate any pre-existing concurrent active calculations per
    # (business_id, tax_year, quarter) before creating the partial unique index.
    active_rows = (
        bind.execute(
            sa.text(
                "SELECT id, business_id, tax_year, quarter "
                "FROM qpd_calculations WHERE status = 'active' "
                "ORDER BY business_id, tax_year, quarter, created_at DESC, id DESC"
            )
        )
        .mappings()
        .all()
    )
    newest_by_quarter: dict[tuple[str, int, int], object] = {}
    for row in active_rows:
        key = (str(row["business_id"]), int(row["tax_year"]), int(row["quarter"]))
        if key not in newest_by_quarter:
            newest_by_quarter[key] = row["id"]
        else:
            bind.execute(
                sa.text(
                    "UPDATE qpd_calculations "
                    "SET status = 'superseded', superseded_by_id = :newest_id "
                    "WHERE id = :old_id"
                ),
                {"newest_id": newest_by_quarter[key], "old_id": row["id"]},
            )

    op.create_index(
        "uq_qpd_calculations_one_active_per_quarter",
        "qpd_calculations",
        ["business_id", "tax_year", "quarter"],
        unique=True,
        postgresql_where=sa.text("status = 'active'"),
        sqlite_where=sa.text("status = 'active'"),
    )
    op.create_index(
        "uq_qpd_payments_calc_idempotency",
        "qpd_payments",
        ["calculation_id", "idempotency_key"],
        unique=True,
        postgresql_where=sa.text("idempotency_key IS NOT NULL"),
        sqlite_where=sa.text("idempotency_key IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_qpd_payments_calc_idempotency", table_name="qpd_payments")
    op.drop_index("uq_qpd_calculations_one_active_per_quarter", table_name="qpd_calculations")

    with op.batch_alter_table("qpd_payments") as batch_op:
        batch_op.drop_constraint("fk_qpd_payments_source_payment_id", type_="foreignkey")
        batch_op.drop_column("is_date_inferred")
        batch_op.drop_column("source_payment_id")
        batch_op.drop_column("idempotency_key")

    op.drop_column("qpd_calculations", "voided_at")
