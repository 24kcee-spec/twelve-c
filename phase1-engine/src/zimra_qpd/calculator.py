"""
ZIMRA QPD calculation engine (Public Notices 17, 36 & 58 of 2026).

Key statutory mechanics:
1. Paragraph 1A (Foreign currency > 50% of estimated total income):
   - Apply the 50:50 basis in accounting for tax separately in foreign and local currency.
   - Prior-year assessed losses b/f and tax computation adjustments reduce the
     pre-split taxable base BEFORE applying the 50:50 split so assessed losses
     are not half-discarded by an artificial post-split floor.
2. Paragraph 1B (Foreign currency <= 50% of estimated total income):
   - Account for tax independently in the currency of trade: USD revenues,
     USD deductions, and USD assessed losses produce USD taxable profit; ZiG
     revenues, ZiG deductions, and ZiG assessed losses produce ZiG taxable profit.
   - Cross-currency expense pooling is NOT applied under Paragraph 1B.
3. Zero-income edge case:
   - When sales and recoupments are zero in both currencies, entered deductions
     remain in their own actual currency without artificial cross-currency splitting,
     and taxable profit/tax due equal zero.
4. Corporate tax = 25% of taxable profit; AIDS levy = 3% of tax payable (25.75%
   effective). Schedule instalments expose both components explicitly.
5. Cumulative QPD method (10% / 35% / 65% / 100%) netted against actual prior
   QPDs confirmed paid and withholding tax credits.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext

from .tax_rules import get_notice58_fixed_qpd_amount, get_tax_rules, resolve_taxpayer_tax_rate
from .section13c import calculate_section13c_credit

_CENTS = Decimal("0.01")


def _d(value: float | int | str | Decimal) -> Decimal:
    """Convert any finite incoming number to Decimal via str() without float drift."""
    if isinstance(value, bool):
        raise ValueError("Boolean values are not valid numeric inputs")
    if isinstance(value, Decimal):
        d = value
    else:
        try:
            d = Decimal(str(value))
        except (InvalidOperation, ValueError, TypeError) as exc:
            raise ValueError(f"Invalid numeric input: {value!r}") from exc
    if not d.is_finite():
        raise ValueError(f"Non-finite numeric input is not allowed: {value!r}")
    return d


def _money(value: Decimal) -> float:
    """Round a Decimal to 2 decimal places using ROUND_HALF_UP and return float."""
    return float(value.quantize(_CENTS, rounding=ROUND_HALF_UP))


@dataclass
class CurrencyExpenses:
    """One currency's allowable deductions for the year (ITF12C rows 10-17)."""

    cost_of_sales: float = 0.0
    salaries: float = 0.0
    other_expenses: float = 0.0
    capital_allowances: float = 0.0

    def total(self) -> float:
        return float(
            _d(self.cost_of_sales)
            + _d(self.salaries)
            + _d(self.other_expenses)
            + _d(self.capital_allowances)
        )


@dataclass
class CurrencyTaxAdjustments:
    """
    Optional TaRMS / Income Tax Act tax-computation adjustments for one currency.

    - `depreciation`, `unapproved_donations`, `entertainment`, `fines_penalties`:
      non-deductible items already booked inside `other_expenses`. They are
      removed from deductible expenses (added back to profit).
    - `recoupments`: taxable asset disposal recoveries added to taxable income.
    - `exempt_income`: non-taxable receipts included in turnover (deducted).
    - `finance_costs`, `scrapping_allowance`: additional allowable tax deductions.
    """

    depreciation: float = 0.0
    unapproved_donations: float = 0.0
    entertainment: float = 0.0
    fines_penalties: float = 0.0
    recoupments: float = 0.0
    exempt_income: float = 0.0
    finance_costs: float = 0.0
    scrapping_allowance: float = 0.0

    def addbacks_total(self) -> Decimal:
        return (
            _d(self.depreciation)
            + _d(self.unapproved_donations)
            + _d(self.entertainment)
            + _d(self.fines_penalties)
        )


@dataclass
class QpdInput:
    """Annual estimates for one business, in both trading currencies."""

    usd_sales: float
    zig_sales: float
    tax_year: int = 2026
    usd_expenses: CurrencyExpenses = field(default_factory=CurrencyExpenses)
    zig_expenses: CurrencyExpenses = field(default_factory=CurrencyExpenses)
    exchange_rate: float = 26.8
    tax_rate: float = 0.25
    aids_levy_rate: float = 0.03
    quarter: int = 1
    previous_qpds_paid_usd: float = 0.0
    previous_qpds_paid_zig: float = 0.0
    assessed_loss_usd: float = 0.0
    assessed_loss_zig: float = 0.0
    other_tax_credits_usd: float = 0.0
    other_tax_credits_zig: float = 0.0
    other_tax_credit_reference: str | None = None
    withholding_credits_usd: float = 0.0
    withholding_credits_zig: float = 0.0
    withholding_section80_usd: float | None = None
    withholding_section80_zig: float | None = None
    withholding_directors_fees_usd: float | None = None
    withholding_directors_fees_zig: float | None = None
    withholding_other_usd: float | None = None
    withholding_other_zig: float | None = None
    withholding_credit_reference: str | None = None
    # Legacy API field names: values are actual qualifying expenditure incurred this year.
    sports_expenditure_credit_usd: float = 0.0
    sports_expenditure_credit_zig: float = 0.0
    sports_activity_type: str | None = None
    sports_programme_name: str | None = None
    sports_programme_registration_reference: str | None = None
    sports_rural_location: str | None = None
    sports_rural_academy_qualification_confirmed: bool = False
    sports_expenditure_date: str | None = None
    sports_prior_year_tax_compliant: bool = False
    sports_nssa_compliant: bool = False
    sports_evidence_reference: str | None = None
    sports_corporate_taxpayer_confirmed: bool = False
    sports_exchange_rate_source: str | None = None
    sports_credit_brought_forward_usd: float = 0.0
    sports_credit_brought_forward_zig: float = 0.0
    sports_credit_brought_forward_tax_year: int | None = None
    sports_credit_brought_forward_reference: str | None = None
    taxpayer_category: str = "company_or_trust"
    special_qpd_case: str = "standard"
    registered_with_zimra: bool = True
    notice58_trade_type: str | None = None
    years_in_operation: int | None = None
    manufacturing_export_percent: float | None = None
    usd_adjustments: CurrencyTaxAdjustments = field(default_factory=CurrencyTaxAdjustments)
    zig_adjustments: CurrencyTaxAdjustments = field(default_factory=CurrencyTaxAdjustments)


@dataclass
class QpdInstalment:
    label: str
    percentage: float
    usd: float
    zig: float
    usd_paid: float = 0.0
    zig_paid: float = 0.0
    income_tax_usd: float = 0.0
    income_tax_zig: float = 0.0
    aids_levy_usd: float = 0.0
    aids_levy_zig: float = 0.0
    return_date: str | None = None

    @property
    def usd_balance(self) -> float:
        return _money(_d(self.usd) - _d(self.usd_paid))

    @property
    def zig_balance(self) -> float:
        return _money(_d(self.zig) - _d(self.zig_paid))


@dataclass
class QpdResult:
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
    sports_credit_eligible_usd: float
    sports_credit_eligible_zig: float
    sports_credit_applied_usd: float
    sports_credit_applied_zig: float
    sports_credit_carried_forward_usd: float
    sports_credit_carried_forward_zig: float
    sports_credit_added_to_assessed_loss_usd: float
    sports_credit_added_to_assessed_loss_zig: float
    schedule: list[QpdInstalment]

    quarter: int
    due_date: str
    cumulative_percentage: float
    cumulative_due_usd: float
    cumulative_due_zig: float
    previous_paid_usd: float
    previous_paid_zig: float
    net_payable_usd: float
    net_payable_zig: float
    rule_mode: str = "50_50_basis"
    return_due_date: str | None = None
    own_taxable_profit_usd: float = 0.0
    own_taxable_profit_zig: float = 0.0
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
    rule_version: str = ""


def _validate_adjustments(
    label: str,
    sales: Decimal,
    expenses: CurrencyExpenses,
    adj: CurrencyTaxAdjustments,
) -> tuple[Decimal, Decimal]:
    fields = (
        adj.depreciation,
        adj.unapproved_donations,
        adj.entertainment,
        adj.fines_penalties,
        adj.recoupments,
        adj.exempt_income,
        adj.finance_costs,
        adj.scrapping_allowance,
    )
    if any(_d(v) < 0 for v in fields):
        raise ValueError(f"{label} tax adjustment figures cannot be negative")

    addbacks = adj.addbacks_total()
    other_exp = _d(expenses.other_expenses)
    if addbacks > other_exp:
        raise ValueError(
            f"{label} non-deductible add-backs ({float(addbacks):,.2f}) cannot exceed "
            f"other expenses entered ({float(other_exp):,.2f})"
        )

    exempt = _d(adj.exempt_income)
    if exempt > sales:
        raise ValueError(
            f"{label} exempt income ({float(exempt):,.2f}) cannot exceed sales entered ({float(sales):,.2f})"
        )

    raw_income = sales - exempt + _d(adj.recoupments)
    raw_deductions = (
        _d(expenses.cost_of_sales)
        + _d(expenses.salaries)
        + (other_exp - addbacks)
        + _d(adj.finance_costs)
        + _d(adj.scrapping_allowance)
        + _d(expenses.capital_allowances)
    )
    return raw_income, raw_deductions


def calculate_qpd(data: QpdInput) -> QpdResult:
    with localcontext() as ctx:
        ctx.prec = 50
        rules = get_tax_rules(data.tax_year)
        exchange_rate = _d(data.exchange_rate)
        if exchange_rate <= 0:
            raise ValueError("exchange_rate must be greater than zero")
        if isinstance(data.quarter, bool) or not isinstance(data.quarter, int) or data.quarter not in rules.qpd_cumulative_percentages:
            raise ValueError("quarter must be 1, 2, 3, or 4")

        fixed_qpd = get_notice58_fixed_qpd_amount(
            data.tax_year, data.special_qpd_case, data.registered_with_zimra, data.notice58_trade_type
        )
        if fixed_qpd is not None:
            if any(_d(value) < 0 for value in (data.previous_qpds_paid_usd, data.previous_qpds_paid_zig)):
                raise ValueError("previous_qpds_paid_usd/zig cannot be negative")
            if any(_d(value) > 0 for value in (
                data.sports_expenditure_credit_usd, data.sports_expenditure_credit_zig,
                data.sports_credit_brought_forward_usd, data.sports_credit_brought_forward_zig,
            )):
                raise ValueError("Section 13C credits cannot be claimed against a Public Notice 58 fixed-QPD amount.")
            if _d(data.other_tax_credits_usd) > 0 or _d(data.other_tax_credits_zig) > 0:
                raise ValueError("Tax credits cannot be applied against a Public Notice 58 fixed-QPD amount.")
            schedule = [
                QpdInstalment(
                    f"Q{q} - {rules.qpd_payment_dates[q]}", 0.25, _money(fixed_qpd), 0.0,
                    return_date=rules.qpd_return_dates[q],
                )
                for q in (1, 2, 3, 4)
            ]
            cumulative_due_usd = fixed_qpd * Decimal(data.quarter)
            previous_paid_usd = _d(data.previous_qpds_paid_usd)
            net_payable_usd = max(Decimal("0"), cumulative_due_usd - previous_paid_usd)
            return QpdResult(
                usd_ratio=0.0, zig_ratio=0.0, payment_ratio_usd=1.0, payment_ratio_zig=0.0,
                adjusted_income_usd=0.0, adjusted_income_zig=0.0,
                adjusted_deductions_usd=0.0, adjusted_deductions_zig=0.0,
                taxable_profit_usd=0.0, taxable_profit_zig=0.0,
                tax_payable_usd=0.0, tax_payable_zig=0.0, aids_levy_usd=0.0, aids_levy_zig=0.0,
                total_tax_usd=_money(fixed_qpd * Decimal("4")), total_tax_zig=0.0,
                sports_credit_eligible_usd=0.0, sports_credit_eligible_zig=0.0,
                sports_credit_applied_usd=0.0, sports_credit_applied_zig=0.0,
                sports_credit_carried_forward_usd=0.0, sports_credit_carried_forward_zig=0.0,
                sports_credit_added_to_assessed_loss_usd=0.0, sports_credit_added_to_assessed_loss_zig=0.0,
                schedule=schedule, quarter=data.quarter, due_date=rules.qpd_payment_dates[data.quarter],
                cumulative_percentage=0.0,
                cumulative_due_usd=_money(cumulative_due_usd), cumulative_due_zig=0.0,
                previous_paid_usd=_money(previous_paid_usd), previous_paid_zig=_money(_d(data.previous_qpds_paid_zig)),
                net_payable_usd=_money(net_payable_usd), net_payable_zig=0.0,
                rule_mode="notice58_fixed_quarterly", return_due_date=rules.qpd_return_dates[data.quarter],
                own_taxable_profit_usd=0.0, own_taxable_profit_zig=0.0,
                quarter_percentage=0.25,
                rule_version=rules.rule_version,
            )

        tax_rate = resolve_taxpayer_tax_rate(
            data.tax_year, data.taxpayer_category, data.special_qpd_case, data.registered_with_zimra,
            data.notice58_trade_type, data.years_in_operation, data.manufacturing_export_percent,
        )
        in_tax_rate = _d(data.tax_rate)
        in_aids_rate = _d(data.aids_levy_rate)
        if in_tax_rate < 0 or in_tax_rate > 1:
            raise ValueError("tax_rate must be between 0 and 1")
        if in_aids_rate < 0 or in_aids_rate > 1:
            raise ValueError("aids_levy_rate must be between 0 and 1")
        if abs(in_tax_rate - tax_rate) > Decimal("1e-9"):
            raise ValueError("Tax rate does not match the selected taxpayer classification and configured tax-year rules.")
        if abs(in_aids_rate - rules.aids_levy_rate) > Decimal("1e-9"):
            raise ValueError("AIDS levy rate is controlled by the configured tax-year rules.")
        aids_levy_rate = rules.aids_levy_rate
        sports_credit = calculate_section13c_credit(
            tax_year=data.tax_year, taxpayer_category=data.taxpayer_category,
            corporate_taxpayer_confirmed=data.sports_corporate_taxpayer_confirmed,
            registered_with_zimra=data.registered_with_zimra, special_qpd_case=data.special_qpd_case,
            expenditure_usd=data.sports_expenditure_credit_usd,
            expenditure_zig=data.sports_expenditure_credit_zig, exchange_rate=exchange_rate,
            activity_type=data.sports_activity_type, programme_name=data.sports_programme_name,
            programme_registration_reference=data.sports_programme_registration_reference,
            rural_location=data.sports_rural_location,
            rural_academy_qualification_confirmed=data.sports_rural_academy_qualification_confirmed,
            expenditure_date=data.sports_expenditure_date,
            prior_year_tax_compliant=data.sports_prior_year_tax_compliant, nssa_compliant=data.sports_nssa_compliant,
            evidence_reference=data.sports_evidence_reference,
            exchange_rate_source=(data.sports_exchange_rate_source if data.sports_exchange_rate_source is not None else ...),
            brought_forward_usd=data.sports_credit_brought_forward_usd,
            brought_forward_zig=data.sports_credit_brought_forward_zig,
            brought_forward_tax_year=data.sports_credit_brought_forward_tax_year,
            brought_forward_reference=data.sports_credit_brought_forward_reference,
        )
        sports_credit_usd_in = sports_credit.eligible_expenditure_usd
        sports_credit_zig_in = sports_credit.eligible_expenditure_zig
        sports_credit_brought_forward_usd = sports_credit.brought_forward_usd
        sports_credit_brought_forward_zig = sports_credit.brought_forward_zig

        usd_sales = _d(data.usd_sales)
        zig_sales = _d(data.zig_sales)
        if usd_sales < 0 or zig_sales < 0:
            raise ValueError("sales figures cannot be negative")

        if any(
            _d(v) < 0
            for v in (
                data.usd_expenses.cost_of_sales,
                data.usd_expenses.salaries,
                data.usd_expenses.other_expenses,
                data.usd_expenses.capital_allowances,
                data.zig_expenses.cost_of_sales,
                data.zig_expenses.salaries,
                data.zig_expenses.other_expenses,
                data.zig_expenses.capital_allowances,
            )
        ):
            raise ValueError("expense figures cannot be negative")

        cumulative_percentages = rules.qpd_cumulative_percentages
        if data.quarter not in cumulative_percentages:
            raise ValueError("quarter must be 1, 2, 3, or 4")

        previous_paid_usd = _d(data.previous_qpds_paid_usd)
        previous_paid_zig = _d(data.previous_qpds_paid_zig)
        assessed_loss_usd_in = _d(data.assessed_loss_usd)
        assessed_loss_zig_in = _d(data.assessed_loss_zig)
        other_credits_usd_in = _d(data.other_tax_credits_usd)
        other_credits_zig_in = _d(data.other_tax_credits_zig)
        leg_wht_usd = _d(data.withholding_credits_usd)
        leg_wht_zig = _d(data.withholding_credits_zig)
        s80_usd = _d(data.withholding_section80_usd or 0.0)
        s80_zig = _d(data.withholding_section80_zig or 0.0)
        dir_usd = _d(data.withholding_directors_fees_usd or 0.0)
        dir_zig = _d(data.withholding_directors_fees_zig or 0.0)
        oth_wht_usd = _d(data.withholding_other_usd or 0.0)
        oth_wht_zig = _d(data.withholding_other_zig or 0.0)
        if any(v < 0 for v in (s80_usd, s80_zig, dir_usd, dir_zig, oth_wht_usd, oth_wht_zig, leg_wht_usd, leg_wht_zig, other_credits_usd_in, other_credits_zig_in)):
            raise ValueError("tax credit and withholding credit amounts cannot be negative")
        has_split_wht_usd = any(v is not None for v in (data.withholding_section80_usd, data.withholding_directors_fees_usd, data.withholding_other_usd))
        has_split_wht_zig = any(v is not None for v in (data.withholding_section80_zig, data.withholding_directors_fees_zig, data.withholding_other_zig))
        split_wht_usd = s80_usd + dir_usd + oth_wht_usd
        split_wht_zig = s80_zig + dir_zig + oth_wht_zig
        withholding_credits_usd_in = split_wht_usd if (has_split_wht_usd and (split_wht_usd > 0 or leg_wht_usd == 0)) else leg_wht_usd
        withholding_credits_zig_in = split_wht_zig if (has_split_wht_zig and (split_wht_zig > 0 or leg_wht_zig == 0)) else leg_wht_zig
        if (
            assessed_loss_usd_in < 0
            or assessed_loss_zig_in < 0
            or withholding_credits_usd_in < 0
            or withholding_credits_zig_in < 0
        ):
            raise ValueError("assessed_loss_usd/zig and withholding_credits_usd/zig cannot be negative")
        if previous_paid_usd < 0 or previous_paid_zig < 0:
            raise ValueError("previous_qpds_paid_usd/zig cannot be negative")
        if other_credits_usd_in + other_credits_zig_in > 0 and data.other_tax_credit_reference is not None and not data.other_tax_credit_reference.strip():
            raise ValueError("Enter the statutory or double-taxation relief reference for eligible tax credits claimed.")
        if withholding_credits_usd_in + withholding_credits_zig_in > 0 and data.withholding_credit_reference is not None and not data.withholding_credit_reference.strip():
            raise ValueError("Enter the withholding certificate or official statement reference for claimed credits.")

        raw_income_usd, raw_ded_usd = _validate_adjustments(
            "USD", usd_sales, data.usd_expenses, data.usd_adjustments
        )
        raw_income_zig, raw_ded_zig = _validate_adjustments(
            "ZiG", zig_sales, data.zig_expenses, data.zig_adjustments
        )

        ZERO = Decimal(0)
        HALF = Decimal("0.5")

        own_taxable_usd = max(ZERO, raw_income_usd - raw_ded_usd - assessed_loss_usd_in)
        own_taxable_zig = max(ZERO, raw_income_zig - raw_ded_zig - assessed_loss_zig_in)

        # --- Currency normalisation (Public Notices 17, 36 & 58 of 2026) ---
        zig_income_in_usd = raw_income_zig / exchange_rate
        total_income_usd = raw_income_usd + zig_income_in_usd

        usd_ratio = raw_income_usd / total_income_usd if total_income_usd > ZERO else ZERO
        zig_ratio = zig_income_in_usd / total_income_usd if total_income_usd > ZERO else ZERO

        if total_income_usd == ZERO:
            rule_mode = "zero_income"
            payment_ratio_usd = ZERO
            payment_ratio_zig = ZERO
            adjusted_income_usd = ZERO
            adjusted_income_zig = ZERO
            adjusted_deductions_usd = raw_ded_usd
            adjusted_deductions_zig = raw_ded_zig
            taxable_profit_usd = ZERO
            taxable_profit_zig = ZERO
        elif usd_ratio > rules.foreign_currency_threshold:
            # Paragraph 1A (> 50% USD): apply 50:50 basis AFTER applying assessed losses
            # to the pre-split taxable base.
            rule_mode = "50_50_basis"
            payment_ratio_usd = HALF
            payment_ratio_zig = HALF

            total_ded_eq = raw_ded_usd + raw_ded_zig / exchange_rate
            total_loss_eq = assessed_loss_usd_in + assessed_loss_zig_in / exchange_rate

            adjusted_income_usd = HALF * total_income_usd
            adjusted_income_zig = HALF * total_income_usd * exchange_rate
            adjusted_deductions_usd = HALF * total_ded_eq
            adjusted_deductions_zig = HALF * total_ded_eq * exchange_rate

            pre_loss_profit_eq = max(ZERO, total_income_usd - total_ded_eq)
            net_taxable_eq = max(ZERO, pre_loss_profit_eq - total_loss_eq)

            taxable_profit_usd = HALF * net_taxable_eq
            taxable_profit_zig = HALF * net_taxable_eq * exchange_rate
        else:
            # Paragraph 1B (<= 50% USD): account independently in the currency of trade.
            rule_mode = "currency_of_trade"
            payment_ratio_usd = usd_ratio
            payment_ratio_zig = zig_ratio
            adjusted_income_usd = raw_income_usd
            adjusted_income_zig = raw_income_zig
            adjusted_deductions_usd = raw_ded_usd
            adjusted_deductions_zig = raw_ded_zig
            taxable_profit_usd = own_taxable_usd
            taxable_profit_zig = own_taxable_zig

        # Distinguish a genuine current-year loss from a nil profit caused only by a prior-year loss.
        if rule_mode == "50_50_basis":
            current_year_profit_usd_equivalent = raw_income_usd + raw_income_zig / exchange_rate - raw_ded_usd - raw_ded_zig / exchange_rate
            assessed_loss_year_usd = current_year_profit_usd_equivalent < ZERO
            assessed_loss_year_zig = assessed_loss_year_usd
        else:
            assessed_loss_year_usd = raw_income_usd - raw_ded_usd < ZERO
            assessed_loss_year_zig = raw_income_zig - raw_ded_zig < ZERO

        # --- Other pre-levy tax credits, Section 13C expenditure credit, then AIDS levy ---
        income_tax_before_credit_usd = taxable_profit_usd * tax_rate
        income_tax_before_credit_zig = taxable_profit_zig * tax_rate
        other_credits_applied_usd = min(income_tax_before_credit_usd, other_credits_usd_in)
        other_credits_applied_zig = min(income_tax_before_credit_zig, other_credits_zig_in)
        remaining_tax_for_13c_usd = max(ZERO, income_tax_before_credit_usd - other_credits_applied_usd)
        remaining_tax_for_13c_zig = max(ZERO, income_tax_before_credit_zig - other_credits_applied_zig)
        sports_credit_added_to_assessed_loss_usd = sports_credit_usd_in if assessed_loss_year_usd else ZERO
        sports_credit_added_to_assessed_loss_zig = sports_credit_zig_in if assessed_loss_year_zig else ZERO
        available_sports_credit_usd = sports_credit_brought_forward_usd if assessed_loss_year_usd else sports_credit_brought_forward_usd + sports_credit_usd_in
        available_sports_credit_zig = sports_credit_brought_forward_zig if assessed_loss_year_zig else sports_credit_brought_forward_zig + sports_credit_zig_in
        sports_credit_applied_usd = min(remaining_tax_for_13c_usd, available_sports_credit_usd)
        sports_credit_applied_zig = min(remaining_tax_for_13c_zig, available_sports_credit_zig)
        sports_credit_carried_forward_usd = available_sports_credit_usd - sports_credit_applied_usd
        sports_credit_carried_forward_zig = available_sports_credit_zig - sports_credit_applied_zig
        tax_payable_usd = max(ZERO, remaining_tax_for_13c_usd - sports_credit_applied_usd)
        tax_payable_zig = max(ZERO, remaining_tax_for_13c_zig - sports_credit_applied_zig)
        aids_levy_usd = tax_payable_usd * aids_levy_rate
        aids_levy_zig = tax_payable_zig * aids_levy_rate
        total_tax_usd = tax_payable_usd + aids_levy_usd
        total_tax_zig = tax_payable_zig + aids_levy_zig

        schedule = [
            QpdInstalment(
                f"Q{q} - {rules.qpd_payment_dates[q]}",
                float(rules.qpd_rules[q].installment_percentage),
                _money(total_tax_usd * rules.qpd_rules[q].installment_percentage),
                _money(total_tax_zig * rules.qpd_rules[q].installment_percentage),
                income_tax_usd=_money(tax_payable_usd * rules.qpd_rules[q].installment_percentage),
                income_tax_zig=_money(tax_payable_zig * rules.qpd_rules[q].installment_percentage),
                aids_levy_usd=_money(aids_levy_usd * rules.qpd_rules[q].installment_percentage),
                aids_levy_zig=_money(aids_levy_zig * rules.qpd_rules[q].installment_percentage),
                return_date=rules.qpd_rules[q].return_date,
            )
            for q in (1, 2, 3, 4)
        ]

        cumulative_pct = cumulative_percentages[data.quarter]
        quarter_pct = rules.qpd_rules[data.quarter].installment_percentage
        cumulative_due_usd = total_tax_usd * cumulative_pct
        cumulative_due_zig = total_tax_zig * cumulative_pct
        net_payable_usd = max(ZERO, cumulative_due_usd - previous_paid_usd - withholding_credits_usd_in)
        net_payable_zig = max(ZERO, cumulative_due_zig - previous_paid_zig - withholding_credits_zig_in)
        excess_usd_transferred = max(ZERO, raw_income_usd - adjusted_income_usd) if rule_mode == "50_50_basis" else ZERO

        return QpdResult(
            usd_ratio=float(usd_ratio),
            zig_ratio=float(zig_ratio),
            payment_ratio_usd=float(payment_ratio_usd),
            payment_ratio_zig=float(payment_ratio_zig),
            adjusted_income_usd=float(adjusted_income_usd),
            adjusted_income_zig=float(adjusted_income_zig),
            adjusted_deductions_usd=float(adjusted_deductions_usd),
            adjusted_deductions_zig=float(adjusted_deductions_zig),
            taxable_profit_usd=float(taxable_profit_usd),
            taxable_profit_zig=float(taxable_profit_zig),
            tax_payable_usd=float(tax_payable_usd),
            tax_payable_zig=float(tax_payable_zig),
            aids_levy_usd=float(aids_levy_usd),
            aids_levy_zig=float(aids_levy_zig),
            total_tax_usd=float(total_tax_usd),
            total_tax_zig=float(total_tax_zig),
            sports_credit_eligible_usd=_money(sports_credit_usd_in),
            sports_credit_eligible_zig=_money(sports_credit_zig_in),
            sports_credit_applied_usd=_money(sports_credit_applied_usd),
            sports_credit_applied_zig=_money(sports_credit_applied_zig),
            sports_credit_carried_forward_usd=_money(sports_credit_carried_forward_usd),
            sports_credit_carried_forward_zig=_money(sports_credit_carried_forward_zig),
            sports_credit_added_to_assessed_loss_usd=_money(sports_credit_added_to_assessed_loss_usd),
            sports_credit_added_to_assessed_loss_zig=_money(sports_credit_added_to_assessed_loss_zig),
            schedule=schedule,
            quarter=data.quarter,
            due_date=rules.qpd_payment_dates[data.quarter],
            cumulative_percentage=float(cumulative_pct),
            cumulative_due_usd=_money(cumulative_due_usd),
            cumulative_due_zig=_money(cumulative_due_zig),
            previous_paid_usd=_money(previous_paid_usd),
            previous_paid_zig=_money(previous_paid_zig),
            net_payable_usd=_money(net_payable_usd),
            net_payable_zig=_money(net_payable_zig),
            rule_mode=rule_mode,
            return_due_date=rules.qpd_return_dates[data.quarter],
            own_taxable_profit_usd=float(own_taxable_usd),
            own_taxable_profit_zig=float(own_taxable_zig),
            quarter_percentage=float(quarter_pct),
            original_income_usd=_money(raw_income_usd),
            original_income_zig=_money(raw_income_zig),
            original_deductions_usd=_money(raw_ded_usd),
            original_deductions_zig=_money(raw_ded_zig),
            fifty_fifty_excess_usd_transferred=_money(excess_usd_transferred),
            income_tax_before_credits_usd=_money(income_tax_before_credit_usd),
            income_tax_before_credits_zig=_money(income_tax_before_credit_zig),
            other_credits_applied_usd=_money(other_credits_applied_usd),
            other_credits_applied_zig=_money(other_credits_applied_zig),
            sports_credit_opening_usd=_money(sports_credit_brought_forward_usd),
            sports_credit_opening_zig=_money(sports_credit_brought_forward_zig),
            total_credits_applied_usd=_money(other_credits_applied_usd + sports_credit_applied_usd),
            total_credits_applied_zig=_money(other_credits_applied_zig + sports_credit_applied_zig),
            withholding_total_usd=_money(withholding_credits_usd_in),
            withholding_total_zig=_money(withholding_credits_zig_in),
            rule_version=rules.rule_version,
        )


def apply_payments(
    schedule: list[QpdInstalment], usd_paid: list[float], zig_paid: list[float]
) -> list[QpdInstalment]:
    if len(usd_paid) != len(schedule) or len(zig_paid) != len(schedule):
        raise ValueError("usd_paid and zig_paid must have one entry per instalment")

    for instalment, u_paid, z_paid in zip(schedule, usd_paid, zig_paid):
        instalment.usd_paid = u_paid
        instalment.zig_paid = z_paid

    return schedule


def project_annual_from_quarter(quarter_value: float, quarters_elapsed: int = 1) -> float:
    if quarters_elapsed <= 0:
        raise ValueError("quarters_elapsed must be at least 1")
    return (quarter_value / quarters_elapsed) * 4
