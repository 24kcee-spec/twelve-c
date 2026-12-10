from decimal import Decimal

import pytest

from zimra_qpd.section13c import calculate_section13c_credit


def valid_claim(**changes):
    values = {
        "tax_year": 2026,
        "taxpayer_category": "company_or_trust",
        "corporate_taxpayer_confirmed": True,
        "registered_with_zimra": True,
        "special_qpd_case": "standard",
        "expenditure_usd": 1000,
        "expenditure_zig": 0,
        "exchange_rate": 26.8,
        "activity_type": "registered_youth_development_programme",
        "programme_name": "Community Youth Sports Programme",
        "programme_registration_reference": "SRC-REG-2026-001",
        "expenditure_date": "2026-07-15",
        "prior_year_tax_compliant": True,
        "nssa_compliant": True,
        "evidence_reference": "INV-SPORT-001",
    }
    values.update(changes)
    return calculate_section13c_credit(**values)


def test_section13c_caps_current_year_usd_and_zig_spend_at_usd_10000_equivalent():
    result = valid_claim(expenditure_usd=6000, expenditure_zig=107200, exchange_rate_source="RBZ Interbank Rate")
    assert result.eligible_expenditure_usd == Decimal("6000.00")
    assert result.eligible_expenditure_zig == Decimal("107200.00")
    result = valid_claim(expenditure_usd=15000, expenditure_zig=268000, exchange_rate_source="RBZ Interbank Rate")
    assert result.eligible_expenditure_usd + result.eligible_expenditure_zig / Decimal("26.8") <= Decimal("10000")


@pytest.mark.parametrize("changes, message", [
    ({"taxpayer_category": "individual_trade"}, "corporate entity"),
    ({"corporate_taxpayer_confirmed": False}, "corporate entity"),
    ({"registered_with_zimra": False}, "registered taxpayer"),
    ({"prior_year_tax_compliant": False}, "preceding year"),
    ({"nssa_compliant": False}, "National Social Security Act"),
    ({"evidence_reference": ""}, "evidence of qualifying expenditure"),
    ({"expenditure_date": "2025-07-15"}, "year of assessment"),
    ({"activity_type": "other"}, "Select a rural sports academy"),
    ({"activity_type": "rural_sports_academy", "rural_location": "Bulawayo Rural District", "rural_academy_qualification_confirmed": False}, "systematically trains"),
    ({"programme_registration_reference": ""}, "Sports and Recreation Commission"),
]) 
def test_section13c_rejects_unqualified_claims(changes, message):
    with pytest.raises(ValueError, match=message):
        valid_claim(**changes)


def test_section13c_carry_forward_starts_after_the_first_eligible_year():
    with pytest.raises(ValueError, match="first eligible year"):
        valid_claim(brought_forward_usd=100, brought_forward_tax_year=2025, brought_forward_reference="FY2025-WP")
    with pytest.raises(ValueError, match="immediately preceding"):
        valid_claim(tax_year=2027, expenditure_date="2027-07-15", brought_forward_usd=100, brought_forward_tax_year=2025, brought_forward_reference="FY2025-WP")
    result = valid_claim(tax_year=2027, expenditure_date="2027-07-15", brought_forward_usd=100, brought_forward_tax_year=2026, brought_forward_reference="FY2026-WP")
    assert result.brought_forward_usd == Decimal("100.00")


def test_section13c_not_available_before_2026():
    with pytest.raises(ValueError, match="available from the 2026"):
        valid_claim(tax_year=2025, expenditure_date="2025-07-15")


def test_section13c_requires_exchange_rate_source_for_zig_expenditure():
    with pytest.raises(ValueError, match="exchange-rate source"):
        valid_claim(expenditure_usd=0, expenditure_zig=26800, exchange_rate_source="")
    with pytest.raises(ValueError, match="exchange-rate source"):
        valid_claim(expenditure_usd=0, expenditure_zig=26800, exchange_rate_source=None)
    with pytest.raises(ValueError, match="exchange-rate source"):
        valid_claim(expenditure_usd=0, expenditure_zig=26800)

