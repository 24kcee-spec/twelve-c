from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from zimra_qpd.tax_rules import DEFAULT_TAX_RULES


class Business(Base):
    """
    One taxable entity belonging to a user. A user can own several (the
    handoff notes the real user runs more than one entity), each with its
    own default exchange rate / rate assumptions so re-entering them every
    quarter isn't necessary.
    """

    __tablename__ = "businesses"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)

    # Defaults only - each QpdCalculation stores the actual values used, so
    # changing a default here never rewrites historical calculations.
    default_exchange_rate: Mapped[float] = mapped_column(Float, default=26.8, nullable=False)
    default_tax_rate: Mapped[float] = mapped_column(Float, default=float(DEFAULT_TAX_RULES.corporate_tax_rate), nullable=False)
    default_aids_levy_rate: Mapped[float] = mapped_column(Float, default=float(DEFAULT_TAX_RULES.aids_levy_rate), nullable=False)
    taxpayer_category: Mapped[str] = mapped_column(String(64), default="company_or_trust", nullable=False)
    special_qpd_case: Mapped[str] = mapped_column(String(64), default="standard", nullable=False)
    registered_with_zimra: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    notice58_trade_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    years_in_operation: Mapped[int | None] = mapped_column(Integer, nullable=True)
    manufacturing_export_percent: Mapped[float | None] = mapped_column(Float, nullable=True)
    wp_firm_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    wp_tin_number: Mapped[str | None] = mapped_column(String(60), nullable=True)
    wp_client_ref: Mapped[str | None] = mapped_column(String(60), nullable=True)
    wp_prepared_by: Mapped[str | None] = mapped_column(String(120), nullable=True)
    wp_reviewed_by: Mapped[str | None] = mapped_column(String(120), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    owner: Mapped["User"] = relationship(back_populates="businesses")  # noqa: F821
    # passive_deletes=True: don't SELECT-load every child row into the
    # session just to issue individual DELETEs (that pattern is what trips
    # "MissingGreenlet"/lazy-load errors on AsyncSession, and is also just
    # slower). The DB-level ForeignKey(ondelete="CASCADE") already does the
    # cleanup; the ORM only needs to know to trust it and not fight it.
    calculations: Mapped[list["QpdCalculation"]] = relationship(  # noqa: F821
        back_populates="business", cascade="all, delete-orphan", passive_deletes=True
    )
    capital_assets: Mapped[list["CapitalAsset"]] = relationship(  # noqa: F821
        back_populates="business", cascade="all, delete-orphan", passive_deletes=True
    )
    monthly_income_entries: Mapped[list["MonthlyIncomeEntry"]] = relationship(  # noqa: F821
        back_populates="business", cascade="all, delete-orphan", passive_deletes=True
    )