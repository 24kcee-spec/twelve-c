"""add taxpayer classification and QPD regime to businesses

Revision ID: e41a9f27c8bd
Revises: ddd1042210c3
Create Date: 2026-12-03
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "e41a9f27c8bd"
down_revision: Union[str, None] = "ddd1042210c3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

def upgrade() -> None:
    op.add_column("businesses", sa.Column("taxpayer_category", sa.String(length=64), nullable=False, server_default="company_or_trust"))
    op.add_column("businesses", sa.Column("special_qpd_case", sa.String(length=64), nullable=False, server_default="standard"))
    op.add_column("businesses", sa.Column("registered_with_zimra", sa.Boolean(), nullable=False, server_default=sa.true()))
    op.add_column("businesses", sa.Column("notice58_trade_type", sa.String(length=64), nullable=True))
    op.add_column("businesses", sa.Column("years_in_operation", sa.Integer(), nullable=True))
    op.add_column("businesses", sa.Column("manufacturing_export_percent", sa.Float(), nullable=True))
    op.alter_column("businesses", "taxpayer_category", server_default=None)
    op.alter_column("businesses", "special_qpd_case", server_default=None)
    op.alter_column("businesses", "registered_with_zimra", server_default=None)

def downgrade() -> None:
    op.drop_column("businesses", "manufacturing_export_percent")
    op.drop_column("businesses", "years_in_operation")
    op.drop_column("businesses", "notice58_trade_type")
    op.drop_column("businesses", "registered_with_zimra")
    op.drop_column("businesses", "special_qpd_case")
    op.drop_column("businesses", "taxpayer_category")
