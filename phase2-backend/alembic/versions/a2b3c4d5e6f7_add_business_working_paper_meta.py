"""add optional working paper letterhead and sign-off fields to businesses

Revision ID: a2b3c4d5e6f7
Revises: f1a2b3c4d5e6
Create Date: 2026-12-24
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a2b3c4d5e6f7"
down_revision: Union[str, Sequence[str], None] = "f1a2b3c4d5e6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("businesses") as batch_op:
        batch_op.add_column(sa.Column("wp_firm_name", sa.String(length=120), nullable=True))
        batch_op.add_column(sa.Column("wp_tin_number", sa.String(length=60), nullable=True))
        batch_op.add_column(sa.Column("wp_client_ref", sa.String(length=60), nullable=True))
        batch_op.add_column(sa.Column("wp_prepared_by", sa.String(length=120), nullable=True))
        batch_op.add_column(sa.Column("wp_reviewed_by", sa.String(length=120), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("businesses") as batch_op:
        batch_op.drop_column("wp_reviewed_by")
        batch_op.drop_column("wp_prepared_by")
        batch_op.drop_column("wp_client_ref")
        batch_op.drop_column("wp_tin_number")
        batch_op.drop_column("wp_firm_name")
