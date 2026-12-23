from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field


class CurrencyExpensesIn(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    cost_of_sales: float = Field(default=0.0, ge=0)
    salaries: float = Field(default=0.0, ge=0)
    other_expenses: float = Field(default=0.0, ge=0)
    capital_allowances: float = Field(default=0.0, ge=0)


class CurrencyTaxAdjustmentsIn(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    depreciation: float = Field(default=0.0, ge=0)
    unapproved_donations: float = Field(default=0.0, ge=0)
    entertainment: float = Field(default=0.0, ge=0)
    fines_penalties: float = Field(default=0.0, ge=0)
    recoupments: float = Field(default=0.0, ge=0)
    exempt_income: float = Field(default=0.0, ge=0)
    finance_costs: float = Field(default=0.0, ge=0)
    scrapping_allowance: float = Field(default=0.0, ge=0)


class QpdCalculationCreate(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    tax_year: int
    quarter_label: str = Field(min_length=1, max_length=64)

    # Which QPD this calculation is FOR (1=March, 2=June, 3=September,
    # 4=December) - drives the engine's cumulative-percentage lookup.
    # Defaults to 1 so older callers/tests that never sent this keep working.
    quarter: int = Field(default=1, ge=1, le=4)

    usd_sales: float = Field(ge=0)
    zig_sales: float = Field(ge=0)
    usd_expenses: CurrencyExpensesIn = Field(default_factory=CurrencyExpensesIn)
    zig_expenses: CurrencyExpensesIn = Field(default_factory=CurrencyExpensesIn)
    usd_adjustments: CurrencyTaxAdjustmentsIn = Field(default_factory=CurrencyTaxAdjustmentsIn)
    zig_adjustments: CurrencyTaxAdjustmentsIn = Field(default_factory=CurrencyTaxAdjustmentsIn)

    # Required for each QPD: user enters the applicable quarterly average auction rate.
    exchange_rate: float = Field(gt=0)
    exchange_rate_source: str | None = Field(default=None, max_length=255)
    exchange_rate_date: str | None = Field(default=None, max_length=10)
    exchange_rate_origin: Literal["user_entered", "retrieved"] | None = None
    # Deprecated legacy request fields are accepted but ignored. The engine
    # always obtains these rates from the verified tax-year registry.
    tax_rate: float | None = Field(default=None, ge=0, le=1, exclude=True)
    aids_levy_rate: float | None = Field(default=None, ge=0, le=1, exclude=True)

    # Leave both undefined/None to let the backend auto-sum this business's
    # CONFIRMED prior-quarter payments for this tax_year. Only pass these to
    # override that (e.g. correcting for a quarter calculated outside the app).
    previous_qpds_paid_usd: float | None = Field(default=None, ge=0)
    previous_qpds_paid_zig: float | None = Field(default=None, ge=0)

    # Prior-year assessed tax loss carried forward - reduces the taxable
    # BASE before tax is computed, not a credit against tax already computed.
    assessed_loss_usd: float = Field(default=0.0, ge=0)
    assessed_loss_zig: float = Field(default=0.0, ge=0)

    # Eligible pre-levy tax credits & double-taxation relief (ITF 12C sequence)
    other_tax_credits_usd: float = Field(default=0.0, ge=0)
    other_tax_credits_zig: float = Field(default=0.0, ge=0)
    other_tax_credit_reference: str | None = Field(default=None, max_length=120)

    # Only non-final withholding tax that is legally creditable and supported
    # by a certificate or official statement may be entered here.
    withholding_credits_usd: float = Field(default=0.0, ge=0)
    withholding_credits_zig: float = Field(default=0.0, ge=0)
    withholding_section80_usd: float | None = Field(default=None, ge=0)
    withholding_section80_zig: float | None = Field(default=None, ge=0)
    withholding_directors_fees_usd: float | None = Field(default=None, ge=0)
    withholding_directors_fees_zig: float | None = Field(default=None, ge=0)
    withholding_other_usd: float | None = Field(default=None, ge=0)
    withholding_other_zig: float | None = Field(default=None, ge=0)
    withholding_credit_reference: str | None = Field(default=None, max_length=120)

    # Legacy field names: record qualifying expenditure incurred in this tax year.
    sports_expenditure_credit_usd: float = Field(default=0.0, ge=0)
    sports_expenditure_credit_zig: float = Field(default=0.0, ge=0)
    sports_activity_type: str | None = Field(default=None, max_length=64)
    sports_programme_name: str | None = Field(default=None, max_length=255)
    sports_programme_registration_reference: str | None = Field(default=None, max_length=120)
    sports_rural_location: str | None = Field(default=None, max_length=255)
    sports_rural_academy_qualification_confirmed: bool = False
    sports_expenditure_date: str | None = Field(default=None, max_length=10)
    sports_prior_year_tax_compliant: bool = False
    sports_nssa_compliant: bool = False
    sports_evidence_reference: str | None = Field(default=None, max_length=255)
    sports_corporate_taxpayer_confirmed: bool = False
    sports_exchange_rate_source: str | None = Field(default=None, max_length=255)
    sports_credit_brought_forward_usd: float = Field(default=0.0, ge=0)
    sports_credit_brought_forward_zig: float = Field(default=0.0, ge=0)
    sports_credit_brought_forward_tax_year: int | None = Field(default=None, ge=2026, le=2100)
    sports_credit_brought_forward_reference: str | None = Field(default=None, max_length=120)
    carry_confirmed_payment: bool = True


class QpdInstalmentOut(BaseModel):
    label: str
    percentage: float
    usd: float
    zig: float
    usd_paid: float
    zig_paid: float
    usd_balance: float
    zig_balance: float
    income_tax_usd: float = 0.0
    income_tax_zig: float = 0.0
    aids_levy_usd: float = 0.0
    aids_levy_zig: float = 0.0
    return_date: str | None = None


class QpdResultJson(BaseModel):
    usd_ratio: float
    zig_ratio: float
    payment_ratio_usd: float
    payment_ratio_zig: float
    adjusted_income_usd: float
    adjusted_income_zig: float
    adjusted_deductions_usd: float
    adjusted_deductions_zig: float
    taxable_profit_usd: float
    taxable_profit_zig: float
    tax_payable_usd: float
    tax_payable_zig: float
    aids_levy_usd: float
    aids_levy_zig: float
    total_tax_usd: float
    total_tax_zig: float
    quarter_percentage: float = 0.0
    original_income_usd: float = 0.0
    original_income_zig: float = 0.0
    original_deductions_usd: float = 0.0
    original_deductions_zig: float = 0.0
    fifty_fifty_excess_usd_transferred: float = 0.0
    income_tax_before_credits_usd: float = 0.0
    income_tax_before_credits_zig: float = 0.0
    other_credits_applied_usd: float = 0.0
    other_credits_applied_zig: float = 0.0
    sports_credit_opening_usd: float = 0.0
    sports_credit_opening_zig: float = 0.0
    total_credits_applied_usd: float = 0.0
    total_credits_applied_zig: float = 0.0
    withholding_total_usd: float = 0.0
    withholding_total_zig: float = 0.0
    sports_credit_eligible_usd: float = 0.0
    sports_credit_eligible_zig: float = 0.0
    sports_credit_applied_usd: float = 0.0
    sports_credit_applied_zig: float = 0.0
    sports_credit_carried_forward_usd: float = 0.0
    sports_credit_carried_forward_zig: float = 0.0
    sports_credit_added_to_assessed_loss_usd: float = 0.0
    sports_credit_added_to_assessed_loss_zig: float = 0.0
    schedule: list[QpdInstalmentOut]

    # The actual amount owed THIS quarter - the headline figure. `schedule`
    # above is a full-year projection at the current estimate and is NOT
    # netted against what's already been paid; this block is.
    quarter: int
    due_date: str
    cumulative_percentage: float
    cumulative_due_usd: float
    cumulative_due_zig: float
    previous_paid_usd: float
    previous_paid_zig: float
    net_payable_usd: float
    net_payable_zig: float
    rule_version: str | None = None


class QpdPaymentCreate(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    payment_date: date
    currency: Literal["USD", "ZIG"]
    amount: float = Field(gt=0)
    reference: str | None = Field(default=None, max_length=128)
    evidence_reference: str | None = Field(default=None, max_length=255)
    is_reversal: bool = False
    idempotency_key: str | None = Field(default=None, max_length=128)


class QpdPaymentOut(BaseModel):
    id: uuid.UUID
    calculation_id: uuid.UUID
    business_id: uuid.UUID
    payment_date: date
    currency: str
    amount: float
    reference: str | None = None
    evidence_reference: str | None = None
    is_reversal: bool
    idempotency_key: str | None = None
    source_payment_id: uuid.UUID | None = None
    is_date_inferred: bool = False
    created_by: uuid.UUID | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class QpdCalculationOut(BaseModel):
    id: uuid.UUID
    business_id: uuid.UUID
    tax_year: int
    quarter_label: str
    quarter: int
    input_json: dict
    result_json: dict
    actual_usd_paid: float | None
    actual_zig_paid: float | None
    payment_confirmed_at: datetime | None
    status: str = "active"
    superseded_by_id: uuid.UUID | None = None
    voided_at: datetime | None = None
    payments: list[QpdPaymentOut] = Field(default_factory=list)
    created_at: datetime

    model_config = {"from_attributes": True}


class ConfirmActualPaymentRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    actual_usd_paid: float = Field(ge=0)
    actual_zig_paid: float = Field(ge=0)
    payment_date: date | None = None
    reference: str | None = Field(default=None, max_length=128)
    evidence_reference: str | None = Field(default=None, max_length=255)
