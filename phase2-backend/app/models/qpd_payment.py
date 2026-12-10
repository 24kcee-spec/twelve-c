from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Index, String, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class QpdPayment(Base):
    """
    Append-only payment and reversal ledger entry tied to a saved QPD calculation.
    Sum of non-reversed amounts minus reversed amounts determines actual_usd_paid /
    actual_zig_paid on the parent QpdCalculation.
    """

    __tablename__ = "qpd_payments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    calculation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("qpd_calculations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    business_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("businesses.id", ondelete="CASCADE"), nullable=False, index=True
    )
    payment_date: Mapped[date] = mapped_column(Date, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False)  # "USD" or "ZIG"
    amount: Mapped[float] = mapped_column(Float, nullable=False)
    reference: Mapped[str | None] = mapped_column(String(128), nullable=True)
    evidence_reference: Mapped[str | None] = mapped_column(String(255), nullable=True)
    is_reversal: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    source_payment_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("qpd_payments.id", ondelete="SET NULL"), nullable=True
    )
    is_date_inferred: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    calculation: Mapped["QpdCalculation"] = relationship(back_populates="payments")  # noqa: F821

    __table_args__ = (
        Index(
            "uq_qpd_payments_calc_idempotency",
            "calculation_id",
            "idempotency_key",
            unique=True,
            postgresql_where=text("idempotency_key IS NOT NULL"),
            sqlite_where=text("idempotency_key IS NOT NULL"),
        ),
    )
