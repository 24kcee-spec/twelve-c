from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Index, Integer, String, Uuid, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

# JSONB on Postgres (indexable, binary-stored); falls back to portable JSON
# on any other backend (e.g. SQLite in tests).
JSONVariant = JSON().with_variant(JSONB, "postgresql")


class QpdCalculation(Base):
    """
    One saved run of the engine for a business/quarter. `input_json` and
    `result_json` are the full dataclasses serialised to JSON - storing the
    complete input alongside the result means a calculation is reproducible
    and auditable even if the engine's internals evolve later, and means we
    never need a migration to add a new derived field to old records.
    """

    __tablename__ = "qpd_calculations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    business_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("businesses.id", ondelete="CASCADE"), nullable=False, index=True
    )

    tax_year: Mapped[int] = mapped_column(Integer, nullable=False)
    quarter_label: Mapped[str] = mapped_column(String(64), nullable=False)  # e.g. "Q1", "Q2"

    # Formal 1-4 value the engine's cumulative math keys off. Kept alongside
    # quarter_label (display string) rather than replacing it, so existing
    # rows don't need their label rewritten - server_default="1" backfills
    # pre-fix rows as Q1 on migration; correct any that were really a later
    # quarter by hand if it matters for their history view.
    quarter: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")

    input_json: Mapped[dict] = mapped_column(JSONVariant, nullable=False)
    result_json: Mapped[dict] = mapped_column(JSONVariant, nullable=False)

    # What was ACTUALLY remitted to ZIMRA for this specific quarter, once
    # the person has paid and comes back to confirm it. Nullable/None means
    # "not yet paid / not yet recorded" - create_calculation() leaves these
    # as None so newly calculated QPDs never masquerade as already paid.
    # This is the field the NEXT quarter's calculation sums up as
    # "previous_qpds_paid", not result_json.net_payable_usd.
    actual_usd_paid: Mapped[float | None] = mapped_column(Float, nullable=True)
    actual_zig_paid: Mapped[float | None] = mapped_column(Float, nullable=True)

    # NULL until confirm_actual_payment() is called - the authoritative
    # timestamp proving the person explicitly recorded/confirmed what they
    # remitted. Used alongside actual_*_paid so legacy rows seeded before
    # this fix are still treated as unconfirmed/unpaid.
    payment_confirmed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Controlled revision lifecycle: active | superseded | voided
    status: Mapped[str] = mapped_column(String(24), nullable=False, server_default="active")
    superseded_by_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("qpd_calculations.id", ondelete="SET NULL"), nullable=True
    )
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    business: Mapped["Business"] = relationship(back_populates="calculations")  # noqa: F821
    payments: Mapped[list["QpdPayment"]] = relationship(  # noqa: F821
        back_populates="calculation",
        cascade="all, delete-orphan",
        order_by="QpdPayment.payment_date.asc(), QpdPayment.created_at.asc()",
    )

    __table_args__ = (
        Index(
            "uq_qpd_calculations_one_active_per_quarter",
            "business_id",
            "tax_year",
            "quarter",
            unique=True,
            postgresql_where=text("status = 'active'"),
            sqlite_where=text("status = 'active'"),
        ),
    )