from decimal import Decimal
"""
These tests check the engine against the EXACT figures already computed by
the user's own 'ITF12C 2025' sheet, cell by cell (rows 6-39), so a pass here
means the Python engine reproduces the workbook's real output, not just its
formulas in the abstract.

Source figures (from the workbook):
  USD sales: 12000, ZIG sales: 0
  USD salaries: 3000, USD other expenses: 8900, everything else: 0
  Exchange rate: 26.8
  -> Adjusted income USD 6000 / ZIG 160800
  -> Adjusted deductions USD 5950 / ZIG 159460
  -> Taxable profit USD 50 / ZIG 1340
  -> Tax payable USD 12.5 / ZIG 335, AIDS levy USD 0.375 / ZIG 10.05
  -> Total tax USD 12.875 / ZIG 345.05
  -> Q1 (10%) USD 1.2875 / ZIG 34.505
"""

import pytest

from zimra_qpd.calculator import (
    CurrencyExpenses,
    QpdInput,
    apply_payments,
    calculate_qpd,
    project_annual_from_quarter,
)


@pytest.fixture
def workbook_example() -> QpdInput:
    return QpdInput(
        usd_sales=12000,
        zig_sales=0,
        usd_expenses=CurrencyExpenses(salaries=3000, other_expenses=8900),
        zig_expenses=CurrencyExpenses(),
        exchange_rate=26.8,
        tax_rate=0.25,
        aids_levy_rate=0.03,
    )


def test_currency_ratio_and_cap(workbook_example):
    result = calculate_qpd(workbook_example)
    # 100% USD trade -> USD dominant -> capped at 50/50
    assert result.usd_ratio == pytest.approx(1.0)
    assert result.zig_ratio == pytest.approx(0.0)
    assert result.payment_ratio_usd == pytest.approx(0.5)
    assert result.payment_ratio_zig == pytest.approx(0.5)


def test_adjusted_income_matches_workbook(workbook_example):
    result = calculate_qpd(workbook_example)
    assert result.adjusted_income_usd == pytest.approx(6000)
    assert result.adjusted_income_zig == pytest.approx(160800)


def test_adjusted_deductions_matches_workbook(workbook_example):
    result = calculate_qpd(workbook_example)
    assert result.adjusted_deductions_usd == pytest.approx(5950)
    assert result.adjusted_deductions_zig == pytest.approx(159460)


def test_taxable_profit_matches_workbook(workbook_example):
    result = calculate_qpd(workbook_example)
    assert result.taxable_profit_usd == pytest.approx(50)
    assert result.taxable_profit_zig == pytest.approx(1340)


def test_tax_and_aids_levy_matches_workbook(workbook_example):
    result = calculate_qpd(workbook_example)
    assert result.tax_payable_usd == pytest.approx(12.5)
    assert result.tax_payable_zig == pytest.approx(335)
    assert result.aids_levy_usd == pytest.approx(0.375)
    assert result.aids_levy_zig == pytest.approx(10.05)
    assert result.total_tax_usd == pytest.approx(12.875)
    assert result.total_tax_zig == pytest.approx(345.05)


def test_qpd_schedule_matches_workbook(workbook_example):
    result = calculate_qpd(workbook_example)
    q1, q2, q3, q4 = result.schedule

    assert q1.usd == pytest.approx(1.29, abs=0.01)
    assert q1.zig == pytest.approx(34.51, abs=0.01)
    assert q2.usd == pytest.approx(3.22, abs=0.01)
    assert q3.usd == pytest.approx(3.86, abs=0.01)
    assert q4.usd == pytest.approx(4.51, abs=0.01)

    # Instalments must sum back to total tax
    assert sum(i.usd for i in result.schedule) == pytest.approx(result.total_tax_usd, abs=0.01)
    assert sum(i.zig for i in result.schedule) == pytest.approx(result.total_tax_zig, abs=0.01)


def test_zig_dominant_uses_uncapped_ratio():
    """When ZIG trade dominates, the 50/50 cap should NOT apply."""
    data = QpdInput(
        usd_sales=1000,
        zig_sales=80400,  # 3000 USD-equivalent at rate 26.8 -> ZIG is 75% of trade
        exchange_rate=26.8,
    )
    result = calculate_qpd(data)
    assert result.usd_ratio < result.zig_ratio
    assert result.payment_ratio_usd == pytest.approx(result.usd_ratio)
    assert result.payment_ratio_zig == pytest.approx(result.zig_ratio)
    assert result.payment_ratio_usd != 0.5


def test_zero_exchange_rate_rejected():
    with pytest.raises(ValueError):
        calculate_qpd(QpdInput(usd_sales=100, zig_sales=0, exchange_rate=0))


def test_negative_sales_rejected():
    with pytest.raises(ValueError):
        calculate_qpd(QpdInput(usd_sales=-1, zig_sales=0, exchange_rate=26.8))


def test_no_income_no_crash():
    """Zero income must not raise a division-by-zero error."""
    result = calculate_qpd(QpdInput(usd_sales=0, zig_sales=0, exchange_rate=26.8))
    assert result.total_tax_usd == 0
    assert result.total_tax_zig == 0


def test_apply_payments_replaces_broken_tracking(workbook_example):
    """
    The original workbook's payment-tracking rows referenced blank cells and
    never worked. This confirms the replacement actually computes balances.
    """
    result = calculate_qpd(workbook_example)
    schedule = apply_payments(
        result.schedule,
        usd_paid=[1.29, 0, 0, 0],
        zig_paid=[34.51, 0, 0, 0],
    )
    assert schedule[0].usd_balance == pytest.approx(0.0, abs=0.01)
    assert schedule[1].usd_balance == pytest.approx(3.22, abs=0.01)


def test_project_annual_from_quarter1():
    # Matches the workbook's own annualisation shortcut: Q1 x 4
    assert project_annual_from_quarter(3000, quarters_elapsed=1) == pytest.approx(12000)


def test_project_annual_rejects_zero_quarters():
    with pytest.raises(ValueError):
        project_annual_from_quarter(1000, quarters_elapsed=0)


def test_zero_income_with_real_expenses_does_not_zero_out_deductions():
    """
    A brand-new business with $0 sales but real entered expenses keeps its
    deductions honestly in their own currency, sets rule_mode='zero_income',
    and sets payment_ratio to 0.0/0.0 without throwing or zeroing deductions.
    """
    result = calculate_qpd(QpdInput(
        usd_sales=0, zig_sales=0, exchange_rate=26.8,
        usd_expenses=CurrencyExpenses(salaries=1200, other_expenses=800),
    ))
    assert result.rule_mode == "zero_income"
    assert result.payment_ratio_usd == pytest.approx(0.0)
    assert result.payment_ratio_zig == pytest.approx(0.0)
    assert result.adjusted_deductions_usd == pytest.approx(2000.0)
    assert result.adjusted_deductions_zig == pytest.approx(0.0)
    assert result.total_tax_usd == pytest.approx(0.0)
    assert result.total_tax_zig == pytest.approx(0.0)


def test_decimal_precision_exact_reconciliation_at_repeating_rate():
    """
    Regression test for the float -> Decimal migration. Exchange rate 3.0
    with sales/expenses chosen so several intermediate ratios are repeating
    binary fractions (thirds).
    """
    data = QpdInput(
        usd_sales=10000,
        zig_sales=20000,  # /3.0 exchange rate -> repeating fraction ratios
        usd_expenses=CurrencyExpenses(cost_of_sales=1000, salaries=1000, other_expenses=1000),
        zig_expenses=CurrencyExpenses(cost_of_sales=3000, salaries=1500, other_expenses=750),
        exchange_rate=3.0,
        tax_rate=0.25,
        aids_levy_rate=0.03,
    )
    result = calculate_qpd(data)

    assert result.usd_ratio + result.zig_ratio == pytest.approx(1.0, abs=1e-9)
    assert result.payment_ratio_usd + result.payment_ratio_zig == pytest.approx(1.0, abs=1e-9)
    assert result.aids_levy_usd == pytest.approx(
        result.tax_payable_usd * data.aids_levy_rate, abs=1e-9
    )

    from decimal import ROUND_HALF_UP, Decimal
    total_usd = Decimal(str(result.total_tax_usd))
    for instalment, pct in zip(result.schedule, [Decimal("0.10"), Decimal("0.25"), Decimal("0.30"), Decimal("0.35")]):
        expected = float((total_usd * pct).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        assert instalment.usd == pytest.approx(expected, abs=1e-9)


def test_assessed_loss_applied_before_50_50_split():
    """Public Notice 17/36/58 of 2026: assessed losses reduce taxable base BEFORE the 50:50 split."""
    result = calculate_qpd(
        QpdInput(
            usd_sales=500_000,
            zig_sales=0,
            usd_expenses=CurrencyExpenses(cost_of_sales=400_000),
            exchange_rate=26.8,
            quarter=1,
            assessed_loss_usd=80_000,
            assessed_loss_zig=0,
        )
    )
    assert result.rule_mode == "50_50_basis"
    assert result.taxable_profit_usd == pytest.approx(10_000.0)
    assert result.taxable_profit_zig == pytest.approx(268_000.0)
    assert result.total_tax_usd == pytest.approx(2_575.0)
    assert result.total_tax_zig == pytest.approx(69_010.0)


def test_paragraph_1b_currency_of_trade_uses_own_currency_expenses():
    """When usd_ratio <= 0.50, Paragraph 1B assesses each currency leg independently."""
    result = calculate_qpd(QpdInput(
        usd_sales=10_000,
        zig_sales=804_000,  # 30,000 USD eq -> 25% USD / 75% ZiG
        usd_expenses=CurrencyExpenses(cost_of_sales=4_000),
        zig_expenses=CurrencyExpenses(cost_of_sales=200_000),
        exchange_rate=26.8,
    ))
    assert result.rule_mode == "currency_of_trade"
    assert result.adjusted_income_usd == pytest.approx(10_000.0)
    assert result.adjusted_deductions_usd == pytest.approx(4_000.0)
    assert result.taxable_profit_usd == pytest.approx(6_000.0)
    assert result.adjusted_income_zig == pytest.approx(804_000.0)
    assert result.adjusted_deductions_zig == pytest.approx(200_000.0)
    assert result.taxable_profit_zig == pytest.approx(604_000.0)


def test_tax_adjustments_addbacks_recoupments_and_2026_dates():
    from zimra_qpd.calculator import CurrencyTaxAdjustments
    result = calculate_qpd(QpdInput(
        usd_sales=100_000,
        zig_sales=0,
        usd_expenses=CurrencyExpenses(other_expenses=20_000),
        usd_adjustments=CurrencyTaxAdjustments(
            depreciation=2_000,
            fines_penalties=1_000,
            recoupments=5_000,
            exempt_income=3_000,
            finance_costs=1_000,
            scrapping_allowance=500,
        ),
        exchange_rate=26.8,
    ))
    # Net income = 100k - 3k + 5k = 102k -> 50% = 51k
    # Deductible expenses = 20k - (2k + 1k) + 1k + 0.5k = 18.5k -> 50% = 9.25k
    assert result.adjusted_income_usd == pytest.approx(51_000.0)
    assert result.adjusted_deductions_usd == pytest.approx(9_250.0)
    assert [i.return_date for i in result.schedule] == [
        "20 March", "20 June", "20 September", "15 December"
    ]
    assert result.schedule[0].income_tax_usd > 0
    assert result.schedule[0].aids_levy_usd > 0



def test_taxpayer_profile_resolves_verified_categories_and_fails_closed_for_boot_after_year_ten():
    from decimal import Decimal
    from zimra_qpd.tax_rules import resolve_taxpayer_tax_rate
    assert resolve_taxpayer_tax_rate(2026, "pension_fund") == Decimal("0.15")
    assert resolve_taxpayer_tax_rate(2026, "manufacturing_exporter", manufacturing_export_percent=51) == Decimal("0.15")
    with pytest.raises(ValueError, match="beyond the second five-year period"):
        resolve_taxpayer_tax_rate(2026, "boot_bot_operator", years_in_operation=11)


def test_notice58_fixed_qpd_is_quarterly_and_migrated_professional_uses_self_assessment():
    from zimra_qpd.calculator import QpdInput, calculate_qpd
    fixed = calculate_qpd(QpdInput(usd_sales=0, zig_sales=0, quarter=2, special_qpd_case="notice58_unregistered_trade", registered_with_zimra=False, notice58_trade_type="spare_parts_dealer"))
    assert fixed.rule_mode == "notice58_fixed_quarterly"
    assert fixed.net_payable_usd == pytest.approx(18000)
    assert fixed.total_tax_usd == pytest.approx(36000)
    migrated = calculate_qpd(QpdInput(usd_sales=100000, zig_sales=0, special_qpd_case="migrated_professional", taxpayer_category="individual_trade"))
    assert migrated.rule_mode == "50_50_basis"
    assert migrated.total_tax_usd > 0


def test_itf12c_prelevy_credits_split_wht_and_qpd3_bridge():
    result = calculate_qpd(
        QpdInput(
            usd_sales=100_000,
            zig_sales=0,
            quarter=3,
            other_tax_credits_usd=1_500,
            other_tax_credit_reference="DTR-2026",
            withholding_section80_usd=400,
            withholding_directors_fees_usd=100,
            withholding_other_usd=50,
            withholding_credit_reference="WHT-2026-01",
            sports_expenditure_credit_usd=2_000,
            sports_corporate_taxpayer_confirmed=True,
            sports_activity_type="registered_youth_development_programme",
            sports_programme_name="Harare Youth Academy",
            sports_programme_registration_reference="SRC-2026-10",
            sports_expenditure_date="2026-08-12",
            sports_prior_year_tax_compliant=True,
            sports_nssa_compliant=True,
            sports_evidence_reference="INV-2026-88",
        )
    )
    assert result.quarter_percentage == pytest.approx(0.30)
    assert result.cumulative_percentage == pytest.approx(0.65)
    assert result.original_income_usd == pytest.approx(100_000)
    assert result.fifty_fifty_excess_usd_transferred == pytest.approx(50_000)
    assert result.income_tax_before_credits_usd == pytest.approx(12_500)
    assert result.other_credits_applied_usd == pytest.approx(1_500)
    assert result.sports_credit_applied_usd == pytest.approx(2_000)
    assert result.tax_payable_usd == pytest.approx(9_000)
    assert result.aids_levy_usd == pytest.approx(270)
    assert result.total_tax_usd == pytest.approx(9_270)
    assert result.withholding_total_usd == pytest.approx(550)
    assert result.net_payable_usd == pytest.approx(5_475.50)
    assert result.rule_version == "2026.2"


def test_engine_does_not_mutate_global_decimal_context_and_rejects_nan_or_bool():
    from decimal import getcontext
    from zimra_qpd.tax_rules import TAX_RULE_REGISTRY, TaxRuleNotFoundError, get_tax_rules

    before_prec = getcontext().prec
    calculate_qpd(QpdInput(usd_sales=12000, zig_sales=0))
    assert getcontext().prec == before_prec

    with pytest.raises(TypeError):
        TAX_RULE_REGISTRY[2027] = TAX_RULE_REGISTRY[2026]  # type: ignore[index]

    with pytest.raises(TaxRuleNotFoundError):
        get_tax_rules(True)  # type: ignore[arg-type]

    with pytest.raises(ValueError, match="Non-finite"):
        calculate_qpd(QpdInput(usd_sales=float("nan"), zig_sales=0))


