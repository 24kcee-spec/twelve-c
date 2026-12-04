from __future__ import annotations

import dataclasses
import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import Business
from app.models.qpd_calculation import QpdCalculation
from app.schemas.qpd_calculation import (
    ConfirmActualPaymentRequest,
    QpdCalculationCreate,
)
from zimra_qpd.calculator import (
    CurrencyExpenses,
    CurrencyTaxAdjustments,
    QpdInput,
    QpdInstalment,
    QpdResult,
    calculate_qpd,
)
from zimra_qpd.tax_rules import QUARTER_DUE_DATES, get_notice58_fixed_qpd_amount, get_tax_rules, resolve_taxpayer_tax_rate


async def _sum_actual_paid_before_quarter(
    db: AsyncSession, business_id: uuid.UUID, tax_year: int, quarter: int
) -> tuple[float, float]:
    """
    Sums CONFIRMED actual payments (actual_usd_paid/actual_zig_paid) for
    this business/tax_year across every quarter strictly before `quarter`.

    Deliberately does NOT fall back to result_json.net_payable_usd for
    unconfirmed quarters - an unconfirmed prior quarter has no reliable
    "what was actually paid" figure yet, and silently substituting the
    calculated-but-unpaid amount would let a skipped confirmation quietly
    understate what's still owed. Unconfirmed prior quarters are excluded
    from the sum; the frontend should surface that as "N unconfirmed prior
    quarter(s) - previous paid may be incomplete" rather than the backend
    guessing.
    """
    # A business may create several revisions of one quarter. The latest
    # calculation is the authoritative version used by the reconciliation
    # view and exports, so carry-forward must use that SAME version only.
    # Summing every historical confirmed row can double-count a payment when
    # a revised record is saved but the old record's deletion fails, or when
    # a caller uses the API without the frontend's replace-old-record flow.
    latest_by_quarter = await get_latest_calculations_by_quarter(db, business_id, tax_year)
    records = [
        record
        for prior_quarter, record in latest_by_quarter.items()
        if prior_quarter < quarter and record.payment_confirmed_at is not None
    ]
    usd_total = sum(r.actual_usd_paid for r in records if r.actual_usd_paid is not None)
    zig_total = sum(r.actual_zig_paid for r in records if r.actual_zig_paid is not None)
    return float(usd_total), float(zig_total)


async def _build_engine_input(
    db: AsyncSession, business: Business, data: QpdCalculationCreate
) -> QpdInput:
    rules = get_tax_rules(data.tax_year)
    if data.exchange_rate is None or data.exchange_rate <= 0:
        raise ValueError("A quarterly average auction exchange rate is required for this QPD calculation.")

    has_split_wht_usd = any(
        v is not None
        for v in (data.withholding_section80_usd, data.withholding_directors_fees_usd, data.withholding_other_usd)
    )
    has_split_wht_zig = any(
        v is not None
        for v in (data.withholding_section80_zig, data.withholding_directors_fees_zig, data.withholding_other_zig)
    )
    split_wht_usd = (
        (data.withholding_section80_usd or 0.0)
        + (data.withholding_directors_fees_usd or 0.0)
        + (data.withholding_other_usd or 0.0)
    )
    split_wht_zig = (
        (data.withholding_section80_zig or 0.0)
        + (data.withholding_directors_fees_zig or 0.0)
        + (data.withholding_other_zig or 0.0)
    )
    effective_wht_usd = (
        split_wht_usd
        if (has_split_wht_usd and (split_wht_usd > 0 or data.withholding_credits_usd == 0))
        else data.withholding_credits_usd
    )
    effective_wht_zig = (
        split_wht_zig
        if (has_split_wht_zig and (split_wht_zig > 0 or data.withholding_credits_zig == 0))
        else data.withholding_credits_zig
    )

    if (
        effective_wht_usd + effective_wht_zig > 0
        and not (data.withholding_credit_reference or "").strip()
    ):
        raise ValueError(
            "Enter the withholding certificate or official statement reference for claimed credits."
        )
    if (
        data.other_tax_credits_usd + data.other_tax_credits_zig > 0
        and not (data.other_tax_credit_reference or "").strip()
    ):
        raise ValueError(
            "Enter the statutory or double-taxation relief reference for eligible tax credits claimed."
        )

    if data.previous_qpds_paid_usd is not None and data.previous_qpds_paid_zig is not None:
        prev_usd, prev_zig = data.previous_qpds_paid_usd, data.previous_qpds_paid_zig
    else:
        prev_usd, prev_zig = await _sum_actual_paid_before_quarter(
            db, business.id, data.tax_year, data.quarter
        )
        # An explicit override for one currency only still wins for that currency.
        if data.previous_qpds_paid_usd is not None:
            prev_usd = data.previous_qpds_paid_usd
        if data.previous_qpds_paid_zig is not None:
            prev_zig = data.previous_qpds_paid_zig

    return QpdInput(
        usd_sales=data.usd_sales,
        zig_sales=data.zig_sales,
        usd_expenses=CurrencyExpenses(**data.usd_expenses.model_dump()),
        zig_expenses=CurrencyExpenses(**data.zig_expenses.model_dump()),
        usd_adjustments=CurrencyTaxAdjustments(**data.usd_adjustments.model_dump()),
        zig_adjustments=CurrencyTaxAdjustments(**data.zig_adjustments.model_dump()),
        tax_year=data.tax_year,
        exchange_rate=data.exchange_rate,
        tax_rate=(
            float(rules.corporate_tax_rate)
            if get_notice58_fixed_qpd_amount(data.tax_year, business.special_qpd_case, business.registered_with_zimra, business.notice58_trade_type) is not None
            else float(resolve_taxpayer_tax_rate(data.tax_year, business.taxpayer_category, business.special_qpd_case, business.registered_with_zimra, business.notice58_trade_type, business.years_in_operation, business.manufacturing_export_percent))
        ),
        aids_levy_rate=float(rules.aids_levy_rate),
        quarter=data.quarter,
        previous_qpds_paid_usd=prev_usd,
        previous_qpds_paid_zig=prev_zig,
        assessed_loss_usd=data.assessed_loss_usd,
        assessed_loss_zig=data.assessed_loss_zig,
        other_tax_credits_usd=data.other_tax_credits_usd,
        other_tax_credits_zig=data.other_tax_credits_zig,
        other_tax_credit_reference=data.other_tax_credit_reference,
        withholding_credits_usd=effective_wht_usd,
        withholding_credits_zig=effective_wht_zig,
        withholding_section80_usd=data.withholding_section80_usd,
        withholding_section80_zig=data.withholding_section80_zig,
        withholding_directors_fees_usd=data.withholding_directors_fees_usd,
        withholding_directors_fees_zig=data.withholding_directors_fees_zig,
        withholding_other_usd=data.withholding_other_usd if has_split_wht_usd else effective_wht_usd,
        withholding_other_zig=data.withholding_other_zig if has_split_wht_zig else effective_wht_zig,
        sports_expenditure_credit_usd=data.sports_expenditure_credit_usd,
        sports_expenditure_credit_zig=data.sports_expenditure_credit_zig,
        sports_activity_type=data.sports_activity_type,
        sports_programme_name=data.sports_programme_name,
        sports_programme_registration_reference=data.sports_programme_registration_reference,
        sports_rural_location=data.sports_rural_location,
        sports_rural_academy_qualification_confirmed=data.sports_rural_academy_qualification_confirmed,
        sports_expenditure_date=data.sports_expenditure_date,
        sports_prior_year_tax_compliant=data.sports_prior_year_tax_compliant,
        sports_nssa_compliant=data.sports_nssa_compliant,
        sports_evidence_reference=data.sports_evidence_reference,
        sports_corporate_taxpayer_confirmed=data.sports_corporate_taxpayer_confirmed,
        sports_exchange_rate_source=data.sports_exchange_rate_source,
        sports_credit_brought_forward_usd=data.sports_credit_brought_forward_usd,
        sports_credit_brought_forward_zig=data.sports_credit_brought_forward_zig,
        sports_credit_brought_forward_tax_year=data.sports_credit_brought_forward_tax_year,
        sports_credit_brought_forward_reference=data.sports_credit_brought_forward_reference,
        taxpayer_category=business.taxpayer_category,
        special_qpd_case=business.special_qpd_case,
        registered_with_zimra=business.registered_with_zimra,
        notice58_trade_type=business.notice58_trade_type,
        years_in_operation=business.years_in_operation,
        manufacturing_export_percent=business.manufacturing_export_percent,
    )


def _schedule_to_dicts(schedule: list[QpdInstalment]) -> list[dict]:
    """
    Serializes QpdInstalment objects by hand, including usd_balance/zig_balance.
    dataclasses.asdict() drops those - they're @property, computed from
    usd/usd_paid, not real dataclass fields. Every caller that turns a
    schedule into result_json MUST go through this, or the balance fields
    silently disappear and the frontend sums undefined -> NaN.
    """
    return [
        {
            "label": i.label,
            "percentage": i.percentage,
            "usd": i.usd,
            "zig": i.zig,
            "usd_paid": i.usd_paid,
            "zig_paid": i.zig_paid,
            "usd_balance": i.usd_balance,
            "zig_balance": i.zig_balance,
            "income_tax_usd": i.income_tax_usd,
            "income_tax_zig": i.income_tax_zig,
            "aids_levy_usd": i.aids_levy_usd,
            "aids_levy_zig": i.aids_levy_zig,
            "return_date": i.return_date,
        }
        for i in schedule
    ]


def _result_to_dict(result: QpdResult) -> dict:
    data = dataclasses.asdict(result)
    data["schedule"] = _schedule_to_dicts(result.schedule)
    return data


async def create_calculation(
    db: AsyncSession, business: Business, data: QpdCalculationCreate
) -> QpdCalculation:
    engine_input = await _build_engine_input(db, business, data)
    result = calculate_qpd(engine_input)

    stored_input = dataclasses.asdict(engine_input)
    stored_input["withholding_credit_reference"] = data.withholding_credit_reference

    record = QpdCalculation(
        business_id=business.id,
        tax_year=data.tax_year,
        quarter_label=data.quarter_label,
        quarter=data.quarter,
        input_json=stored_input,
        result_json=_result_to_dict(result),
        # Newly calculated QPDs have not been paid yet. Leave both fields
        # None (and payment_confirmed_at None) until the user explicitly
        # records what they paid via confirm_actual_payment().
        actual_usd_paid=None,
        actual_zig_paid=None,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return record


async def list_calculations(db: AsyncSession, business_id: uuid.UUID) -> list[QpdCalculation]:
    result = await db.execute(
        select(QpdCalculation)
        .where(QpdCalculation.business_id == business_id)
        .order_by(QpdCalculation.tax_year.desc(), QpdCalculation.created_at.desc())
    )
    return list(result.scalars())


async def get_calculation(db: AsyncSession, business_id: uuid.UUID, calc_id: uuid.UUID) -> QpdCalculation | None:
    result = await db.execute(
        select(QpdCalculation).where(
            QpdCalculation.id == calc_id, QpdCalculation.business_id == business_id
        )
    )
    return result.scalar_one_or_none()


# --- apply_payments_to_calculation() removed (Twelve C, Sep 21 session) ---
# This used to let the frontend edit result_json.schedule[]'s usd_paid/
# zig_paid via POST /payments - schedule is a flat-share, full-year
# PROJECTION rebuilt from scratch on every calculate_qpd() call (see
# zimra_qpd/calculator.py module docstring, section 5), so those edits
# were disconnected from actual_usd_paid/actual_zig_paid, the field every
# later quarter's calculation actually reads (_sum_actual_paid_before_
# quarter below). Nothing typed via that endpoint ever propagated forward
# - that mismatch was the root cause of "paying QPD1 doesn't bring
# anything down when QPD2 is calculated." confirm_actual_payment() below
# is the correct, sole way to record what was actually remitted; the route
# (POST /payments) and its ApplyPaymentsRequest schema were deleted at the
# same time as this function so the broken path can't be silently re-wired
# from the frontend again. The engine's own apply_payments() pure function
# (zimra_qpd/calculator.py) was deliberately left alone - it's a tested,
# independent utility, not the bug.


async def delete_calculation(db: AsyncSession, record: QpdCalculation) -> None:
    await db.delete(record)
    await db.commit()


async def confirm_actual_payment(
    db: AsyncSession, record: QpdCalculation, data: ConfirmActualPaymentRequest
) -> QpdCalculation:
    """
    Overwrites the seeded actual_usd_paid/actual_zig_paid with what the
    person confirms they genuinely remitted to ZIMRA. This is the figure
    every LATER quarter's auto-sum (_sum_actual_paid_before_quarter) reads,
    so correcting a real underpayment/overpayment here is what makes the
    next quarter's net_payable come out right.
    """
    record.actual_usd_paid = data.actual_usd_paid
    record.actual_zig_paid = data.actual_zig_paid
    record.payment_confirmed_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(record)
    return record


# --- Step 2 of the TaRMS-guide compliance layer: per-quarter audit trail ---
# (see HANDOVER.md). Assembles the year's four QPD checkpoints into the
# same shape as the PDF's own worked example - this is pure read/assembly
# over data the app already stores; nothing new is persisted here.


@dataclasses.dataclass
class QuarterBreakdownRow:
    """
    One row of the worked-example table for a single quarter. `has_calculation`
    is False (and every money field is None) for a quarter the business
    hasn't run yet this tax year - due_date/quarter_label are still filled
    in from the engine's own schedule so the row is displayable either way.
    """

    quarter: int
    quarter_label: str
    due_date: str
    has_calculation: bool
    calculation_id: uuid.UUID | None
    calculated_at: datetime | None

    # ITF12C row 30 equivalent - the taxable profit the year's tax estimate
    # is computed on, at the time this quarter was calculated.
    projected_annual_profit_usd: float | None
    projected_annual_profit_zig: float | None

    total_projected_tax_usd: float | None
    total_projected_tax_zig: float | None

    cumulative_percentage: float | None
    required_cumulative_tax_usd: float | None
    required_cumulative_tax_zig: float | None
    previous_paid_usd: float | None
    previous_paid_zig: float | None
    net_due_usd: float | None
    net_due_zig: float | None

    # What's recorded against this quarter as actually remitted. This is
    # whatever confirm_actual_payment() last set, OR the seeded net-payable
    # default if the person never confirmed it - check payment_confirmed_at
    # below (None means still just the seeded assumption, not a genuine
    # confirmation) before treating these figures as real.
    actual_usd_paid: float | None
    actual_zig_paid: float | None

    # None = never confirmed (actual_*_paid above is still just the seeded
    # net_payable assumption from calculation time). Non-None = the person
    # explicitly confirmed this figure via confirm_actual_payment() at this
    # timestamp - only then should a reconciliation view treat it as real.
    payment_confirmed_at: datetime | None


@dataclasses.dataclass
class TaxYearBreakdown:
    business_id: uuid.UUID
    tax_year: int
    quarters: list[QuarterBreakdownRow]  # always exactly 4 rows, Q1..Q4 in order

    # Sum of actual_usd_paid/actual_zig_paid across every quarter that has
    # been GENUINELY CONFIRMED via confirm_actual_payment() this tax year
    # (payment_confirmed_at is not None). A calculated-but-unconfirmed
    # quarter contributes nothing here - same reasoning as
    # _sum_actual_paid_before_quarter's cross-year carry-forward: silently
    # counting the seeded net_payable assumption as "remitted" would let a
    # skipped confirmation understate what's actually still owed. This is
    # the figure fed into assess_accuracy_dual() as total_remitted.
    total_remitted_usd: float
    total_remitted_zig: float

    quarters_missing: list[int]  # e.g. [3, 4] if only Q1/Q2 have been run

    # Calculated but never confirmed via confirm_actual_payment() - distinct
    # from quarters_missing (never calculated at all). A reconciliation view
    # should flag these separately: "N unconfirmed prior quarter(s) -
    # total_remitted may understate what's actually been paid."
    quarters_unconfirmed: list[int]

    latest_calculated_quarter: int | None  # highest quarter number with a calculation


def _row_from_calculation(record: QpdCalculation | None, quarter: int) -> QuarterBreakdownRow:
    if record is None:
        return QuarterBreakdownRow(
            quarter=quarter,
            quarter_label=f"Q{quarter}",
            due_date=QUARTER_DUE_DATES[quarter],
            has_calculation=False,
            calculation_id=None,
            calculated_at=None,
            projected_annual_profit_usd=None,
            projected_annual_profit_zig=None,
            total_projected_tax_usd=None,
            total_projected_tax_zig=None,
            cumulative_percentage=None,
            required_cumulative_tax_usd=None,
            required_cumulative_tax_zig=None,
            previous_paid_usd=None,
            previous_paid_zig=None,
            net_due_usd=None,
            net_due_zig=None,
            actual_usd_paid=None,
            actual_zig_paid=None,
            payment_confirmed_at=None,
        )

    result = record.result_json
    return QuarterBreakdownRow(
        quarter=quarter,
        quarter_label=record.quarter_label,
        # Read from the stored result, not QUARTER_DUE_DATES, so a row
        # always reflects what the engine actually returned at calc time -
        # falls back to the live schedule only if an old record predates
        # this field ever being stored.
        due_date=result.get("due_date", QUARTER_DUE_DATES[quarter]),
        has_calculation=True,
        calculation_id=record.id,
        calculated_at=record.created_at,
        projected_annual_profit_usd=result.get("taxable_profit_usd"),
        projected_annual_profit_zig=result.get("taxable_profit_zig"),
        total_projected_tax_usd=result.get("total_tax_usd"),
        total_projected_tax_zig=result.get("total_tax_zig"),
        cumulative_percentage=result.get("cumulative_percentage"),
        required_cumulative_tax_usd=result.get("cumulative_due_usd"),
        required_cumulative_tax_zig=result.get("cumulative_due_zig"),
        previous_paid_usd=result.get("previous_paid_usd"),
        previous_paid_zig=result.get("previous_paid_zig"),
        net_due_usd=result.get("net_payable_usd"),
        net_due_zig=result.get("net_payable_zig"),
        actual_usd_paid=(
            record.actual_usd_paid if record.payment_confirmed_at is not None else None
        ),
        actual_zig_paid=(
            record.actual_zig_paid if record.payment_confirmed_at is not None else None
        ),
        payment_confirmed_at=record.payment_confirmed_at,
    )


async def get_latest_calculations_by_quarter(
    db: AsyncSession, business_id: uuid.UUID, tax_year: int
) -> dict[int, QpdCalculation]:
    """
    The most recent QpdCalculation row for each quarter (1..4) of one
    business/tax_year that has been calculated at least once. A quarter
    with no calculation yet is simply absent from the returned dict - never
    a fabricated placeholder.

    If a quarter was recalculated more than once, the MOST RECENT run wins
    (by created_at) - older runs for the same quarter are superseded, not
    averaged or listed separately; they remain individually retrievable via
    list_calculations()/get_calculation() for anyone who needs the history.

    Shared by get_tax_year_breakdown() (the compliance/reconciliation view)
    and the Working Papers Excel/PDF export (app/api/routes/exports.py) -
    both need "the one calculation that currently represents each quarter",
    just projected into different shapes afterward.
    """
    result = await db.execute(
        select(QpdCalculation)
        .where(
            QpdCalculation.business_id == business_id,
            QpdCalculation.tax_year == tax_year,
        )
        .order_by(QpdCalculation.quarter.asc(), QpdCalculation.created_at.desc(), QpdCalculation.id.desc())
    )
    records = result.scalars().all()

    latest_by_quarter: dict[int, QpdCalculation] = {}
    for record in records:
        # First record seen per quarter wins, since the query is already
        # ordered created_at DESC within each quarter.
        latest_by_quarter.setdefault(record.quarter, record)
    return latest_by_quarter


async def get_tax_year_breakdown(
    db: AsyncSession, business_id: uuid.UUID, tax_year: int
) -> TaxYearBreakdown:
    """
    Assembles the four-quarter audit trail for one business/tax_year, shaped
    like the ZIMRA guide's worked example: quarter, due date, projected
    annual profit, total projected tax, cumulative %, required cumulative
    tax, less cumulative paid previously, net due.
    """
    latest_by_quarter = await get_latest_calculations_by_quarter(db, business_id, tax_year)
    rows = [_row_from_calculation(latest_by_quarter.get(q), q) for q in (1, 2, 3, 4)]

    total_remitted_usd = sum(
        r.actual_usd_paid
        for r in rows
        if r.payment_confirmed_at is not None and r.actual_usd_paid is not None
    )
    total_remitted_zig = sum(
        r.actual_zig_paid
        for r in rows
        if r.payment_confirmed_at is not None and r.actual_zig_paid is not None
    )

    quarters_missing = [r.quarter for r in rows if not r.has_calculation]
    quarters_unconfirmed = [
        r.quarter
        for r in rows
        if r.has_calculation
        and r.payment_confirmed_at is None
        and not ((r.net_due_usd or 0.0) <= 0.01 and (r.net_due_zig or 0.0) <= 0.01)
    ]
    calculated_quarters = [r.quarter for r in rows if r.has_calculation]
    latest_calculated_quarter = max(calculated_quarters) if calculated_quarters else None

    return TaxYearBreakdown(
        business_id=business_id,
        tax_year=tax_year,
        quarters=rows,
        total_remitted_usd=float(total_remitted_usd),
        total_remitted_zig=float(total_remitted_zig),
        quarters_missing=quarters_missing,
        quarters_unconfirmed=quarters_unconfirmed,
        latest_calculated_quarter=latest_calculated_quarter,
    )