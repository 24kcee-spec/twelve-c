"""add_capital_assets_business_id_index

Revision ID: ddd1042210c3
Revises: d2d04b923a1a
Create Date: 2026-09-24 09:28:19.998226

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'ddd1042210c3'
down_revision: Union[str, None] = 'd2d04b923a1a'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    created_table = False
    if "capital_assets" not in inspector.get_table_names():
        op.create_table(
            "capital_assets",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("business_id", sa.Uuid(), nullable=False),
            sa.Column("description", sa.String(length=255), nullable=False),
            sa.Column("category", sa.String(length=64), nullable=False),
            sa.Column("cost_usd", sa.Float(), server_default="0", nullable=False),
            sa.Column("cost_zig", sa.Float(), server_default="0", nullable=False),
            sa.Column("year_acquired", sa.Integer(), nullable=False),
            sa.Column("elect_sia", sa.Boolean(), server_default=sa.false(), nullable=False),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.text("CURRENT_TIMESTAMP"),
                nullable=False,
            ),
            sa.ForeignKeyConstraint(["business_id"], ["businesses.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        created_table = True

    existing_indexes = (
        set()
        if created_table
        else {idx["name"] for idx in inspector.get_indexes("capital_assets")}
    )
    if op.f("ix_capital_assets_business_id") not in existing_indexes:
        op.create_index(
            op.f("ix_capital_assets_business_id"),
            "capital_assets",
            ["business_id"],
            unique=False,
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "capital_assets" in inspector.get_table_names():
        existing_indexes = {idx["name"] for idx in inspector.get_indexes("capital_assets")}
        if op.f("ix_capital_assets_business_id") in existing_indexes:
            op.drop_index(op.f("ix_capital_assets_business_id"), table_name="capital_assets")
