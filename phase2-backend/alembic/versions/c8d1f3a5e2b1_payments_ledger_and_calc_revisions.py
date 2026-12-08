"""add qpd payments ledger and calculation revision history

Revision ID: c8d1f3a5e2b1
Revises: b7c9e2d4f1a0
Create Date: 2026-12-08
"""
from typing import Sequence, Union
import uuid

from alembic import op
import sqlalchemy as sa


revision: str = "c8d1f3a5e2b1"
down_revision: Union[str, Sequence[str], None] = "b7c9e2d4f1a0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "qpd_calculations",
        sa.Column("status", sa.String(length=24), server_default="active", nullable=False),
    )
    op.add_column(
        "qpd_calculations",
        sa.Column("superseded_by_id", sa.Uuid(), nullable=True),
    )
    op.create_foreign_key(
        "fk_qpd_calculations_superseded_by_id",
        "qpd_calculations",
        "qpd_calculations",
        ["superseded_by_id"],
        ["id"],
        ondelete="SET NULL",
    )

    op.create_table(
        "qpd_payments",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("calculation_id", sa.Uuid(), nullable=False),
        sa.Column("business_id", sa.Uuid(), nullable=False),
        sa.Column("payment_date", sa.Date(), nullable=False),
        sa.Column("currency", sa.String(length=8), nullable=False),
        sa.Column("amount", sa.Float(), nullable=False),
        sa.Column("reference", sa.String(length=128), nullable=True),
        sa.Column("evidence_reference", sa.String(length=255), nullable=True),
        sa.Column("is_reversal", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["calculation_id"], ["qpd_calculations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["business_id"], ["businesses.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_qpd_payments_calculation_id"), "qpd_payments", ["calculation_id"], unique=False)
    op.create_index(op.f("ix_qpd_payments_business_id"), "qpd_payments", ["business_id"], unique=False)
    op.create_index("ix_qpd_payments_biz_date", "qpd_payments", ["business_id", "payment_date"], unique=False)

    # Backfill ledger rows for already-confirmed QPD calculations so every confirmed
    # payment appears in the normalized ledger.
    bind = op.get_bind()
    confirmed_rows = bind.execute(
        sa.text(
            "SELECT id, business_id, actual_usd_paid, actual_zig_paid, payment_confirmed_at "
            "FROM qpd_calculations WHERE payment_confirmed_at IS NOT NULL"
        )
    ).mappings().all()

    insert_stmt = sa.text(
        "INSERT INTO qpd_payments "
        "(id, calculation_id, business_id, payment_date, currency, amount, reference, evidence_reference, is_reversal, created_at) "
        "VALUES (:id, :calculation_id, :business_id, :payment_date, :currency, :amount, :reference, :evidence_reference, :is_reversal, :created_at)"
    )
    for row in confirmed_rows:
        pay_date = row["payment_confirmed_at"].date() if hasattr(row["payment_confirmed_at"], "date") else row["payment_confirmed_at"]
        usd_amt = float(row["actual_usd_paid"] or 0.0)
        zig_amt = float(row["actual_zig_paid"] or 0.0)
        if usd_amt > 0:
            bind.execute(
                insert_stmt,
                {
                    "id": str(uuid.uuid4()),
                    "calculation_id": str(row["id"]),
                    "business_id": str(row["business_id"]),
                    "payment_date": pay_date,
                    "currency": "USD",
                    "amount": usd_amt,
                    "reference": "Migrated confirmed payment",
                    "evidence_reference": None,
                    "is_reversal": False,
                    "created_at": row["payment_confirmed_at"],
                },
            )
        if zig_amt > 0:
            bind.execute(
                insert_stmt,
                {
                    "id": str(uuid.uuid4()),
                    "calculation_id": str(row["id"]),
                    "business_id": str(row["business_id"]),
                    "payment_date": pay_date,
                    "currency": "ZIG",
                    "amount": zig_amt,
                    "reference": "Migrated confirmed payment",
                    "evidence_reference": None,
                    "is_reversal": False,
                    "created_at": row["payment_confirmed_at"],
                },
            )


def downgrade() -> None:
    op.drop_index("ix_qpd_payments_biz_date", table_name="qpd_payments")
    op.drop_index(op.f("ix_qpd_payments_business_id"), table_name="qpd_payments")
    op.drop_index(op.f("ix_qpd_payments_calculation_id"), table_name="qpd_payments")
    op.drop_table("qpd_payments")
    op.drop_constraint("fk_qpd_calculations_superseded_by_id", "qpd_calculations", type_="foreignkey")
    op.drop_column("qpd_calculations", "superseded_by_id")
    op.drop_column("qpd_calculations", "status")
