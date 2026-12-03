"""
QPD payment comparison — not a statutory penalty or compliance assessment.

Income Tax Act section 72(10) treats a QPD deficit as unpaid provisional tax
after the relevant payment date. Section 72(11) empowers the Commissioner-
General to waive all or part of interest under section 71(2) in specified
circumstances. Neither provision creates the former 90%/95% thresholds or a
fixed penalty calculation.

This module only compares confirmed remittances with the current estimate.
It deliberately returns no ratio, statutory shortfall, or penalty amount.
"""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP, getcontext
from enum import Enum

getcontext().prec = 50
_CENTS = Decimal("0.01")


class ComplianceStatus(str, Enum):
    REVIEW_REQUIRED = "review_required"
    NO_TAX_DUE = "no_tax_due"
    # Retained for compatibility with older stored/API clients. Never emitted
    # by this module because Twelve C does not adjudicate statutory compliance.
    FULLY_COMPLIANT = "fully_compliant"
    WITHIN_BUFFER = "within_buffer"
    UNDER_ESTIMATED = "under_estimated"


def _d(value: float | int | str | Decimal) -> Decimal:
    return value if isinstance(value, Decimal) else Decimal(str(value))


def _money(value: Decimal) -> float:
    return float(value.quantize(_CENTS, rounding=ROUND_HALF_UP))


@dataclass
class ComplianceCheck:
    status: ComplianceStatus
    is_final: bool
    reference_tax: float
    total_remitted: float
    accuracy_ratio: float | None
    shortfall_to_90pct: float | None
    shortfall_to_95pct: float | None
    max_penalty_exposure: float | None
    message: str


def assess_accuracy(
    reference_tax_usd: float,
    total_remitted_usd: float,
    *,
    is_final: bool = False,
) -> ComplianceCheck:
    reference = _d(reference_tax_usd)
    remitted = _d(total_remitted_usd)
    has_tax = reference > 0
    return ComplianceCheck(
        status=ComplianceStatus.REVIEW_REQUIRED if has_tax else ComplianceStatus.NO_TAX_DUE,
        is_final=is_final,
        reference_tax=_money(reference),
        total_remitted=_money(remitted),
        accuracy_ratio=None,
        shortfall_to_90pct=None,
        shortfall_to_95pct=None,
        max_penalty_exposure=None,
        message=(
            "Payment comparison only — not a statutory compliance or penalty assessment. "
            "Section 72(10) treats a QPD deficit as unpaid provisional tax from its due date. "
            "Section 72(11) concerns the Commissioner-General's discretion to waive all or "
            "part of interest under section 71(2) in specified circumstances."
            if has_tax
            else "No tax estimate is available for comparison."
        ),
    )


@dataclass
class DualCurrencyComplianceCheck:
    usd: ComplianceCheck
    zig: ComplianceCheck

    @property
    def overall_status(self) -> ComplianceStatus:
        if self.usd.status == ComplianceStatus.REVIEW_REQUIRED or self.zig.status == ComplianceStatus.REVIEW_REQUIRED:
            return ComplianceStatus.REVIEW_REQUIRED
        return ComplianceStatus.NO_TAX_DUE


def assess_accuracy_dual(
    reference_tax_usd: float,
    reference_tax_zig: float,
    total_remitted_usd: float,
    total_remitted_zig: float,
    *,
    is_final: bool = False,
) -> DualCurrencyComplianceCheck:
    return DualCurrencyComplianceCheck(
        usd=assess_accuracy(reference_tax_usd, total_remitted_usd, is_final=is_final),
        zig=assess_accuracy(reference_tax_zig, total_remitted_zig, is_final=is_final),
    )
