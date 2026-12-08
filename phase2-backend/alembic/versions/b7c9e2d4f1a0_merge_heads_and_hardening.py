"""merge alembic heads and add security hardening columns and query indexes

Revision ID: b7c9e2d4f1a0
Revises: 180e8e96641d, e41a9f27c8bd
Create Date: 2026-12-08
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b7c9e2d4f1a0"
down_revision: Union[str, Sequence[str], None] = ("180e8e96641d", "e41a9f27c8bd")
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("mfa_last_totp_step", sa.BigInteger(), nullable=True))
    op.add_column("refresh_tokens", sa.Column("rotated_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "consumed_mfa_challenges",
        sa.Column("jti", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "consumed_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("jti"),
    )
    op.create_index(
        op.f("ix_consumed_mfa_challenges_user_id"),
        "consumed_mfa_challenges",
        ["user_id"],
        unique=False,
    )

    op.create_index(
        "ix_qpd_calculations_biz_yr_qtr_created",
        "qpd_calculations",
        ["business_id", "tax_year", "quarter", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_monthly_income_biz_yr_month",
        "monthly_income_entries",
        ["business_id", "tax_year", "month"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_monthly_income_biz_yr_month", table_name="monthly_income_entries")
    op.drop_index("ix_qpd_calculations_biz_yr_qtr_created", table_name="qpd_calculations")
    op.drop_index(op.f("ix_consumed_mfa_challenges_user_id"), table_name="consumed_mfa_challenges")
    op.drop_table("consumed_mfa_challenges")
    op.drop_column("refresh_tokens", "rotated_at")
    op.drop_column("users", "mfa_last_totp_step")
