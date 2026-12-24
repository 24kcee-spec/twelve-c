"""
Versioned ZIMRA tax-rule registry used by the Twelve C calculation engine.

This module is deliberately data-first. Tax-year-specific rules live here
instead of being repeated inside calculator.py, exports, or UI assumptions.

The registry records:
- corporate tax rate
- AIDS levy rate
- QPD instalment percentages
- QPD payment dates and verified return due dates
- currency-treatment rule (Public Notices 17, 36 & 58 of 2026)
- official source URLs and verification metadata
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from types import MappingProxyType
from typing import Mapping


@dataclass(frozen=True)
class QpdRule:
    quarter: int
    installment_percentage: Decimal
    payment_date: str
    return_date: str | None = None


@dataclass(frozen=True)
class TaxRuleSet:
    tax_year: int
    effective_from: date
    effective_to: date
    corporate_tax_rate: Decimal
    aids_levy_rate: Decimal
    qpd_rules: Mapping[int, QpdRule]
    foreign_currency_threshold: Decimal
    foreign_currency_rule: str
    exchange_rate_source: str
    source_urls: tuple[str, ...]
    verified_at: date
    verification_basis: str
    rule_version: str = "2026.2"
    notes: str = ""

    @property
    def qpd_cumulative_percentages(self) -> dict[int, Decimal]:
        cumulative = Decimal("0")
        result: dict[int, Decimal] = {}
        for quarter in (1, 2, 3, 4):
            rule = self.qpd_rules[quarter]
            cumulative += rule.installment_percentage
            result[quarter] = cumulative
        return result

    @property
    def qpd_payment_dates(self) -> dict[int, str]:
        return {q: rule.payment_date for q, rule in self.qpd_rules.items()}

    @property
    def qpd_return_dates(self) -> dict[int, str | None]:
        return {q: rule.return_date for q, rule in self.qpd_rules.items()}


# Official ZIMRA 2026 Public Notices 17, 36 & 58:
# - Corporate tax = 25%, AIDS levy = 3% of tax chargeable (25.75% effective)
# - QPD instalment percentages = 10% / 25% / 30% / 35% (cumulative 10/35/65/100)
# - Return due dates = 20 Mar (PN 17), 20 Jun (PN 36), 20 Sep, 15 Dec (PN 58)
# - Payment due dates = 25 Mar (PN 17), 25 Jun (PN 36), 25 Sep, 20 Dec (PN 58)
# - >50% foreign-currency estimated income -> 50:50 basis (Par. 1A)
# - <=50% foreign-currency estimated income -> currency of trade (Par. 1B)
TAX_RULES_2026 = TaxRuleSet(
    tax_year=2026,
    effective_from=date(2026, 1, 1),
    effective_to=date(2026, 12, 31),
    corporate_tax_rate=Decimal("0.25"),
    aids_levy_rate=Decimal("0.03"),
    qpd_rules=MappingProxyType({
        1: QpdRule(1, Decimal("0.10"), "25 March", "20 March"),
        2: QpdRule(2, Decimal("0.25"), "25 June", "20 June"),
        3: QpdRule(3, Decimal("0.30"), "25 September", "20 September"),
        4: QpdRule(4, Decimal("0.35"), "20 December", "15 December"),
    }),
    foreign_currency_threshold=Decimal("0.50"),
    foreign_currency_rule=(
        "If estimated total income is more than 50% foreign currency, apply the "
        "50/50 basis; at 50% or less, account independently in the currency of trade "
        "(Public Notices 17, 36 & 58 of 2026)."
    ),
    exchange_rate_source=(
        "ZIMRA Domestic Taxes Exchange Rates — 2026 QPD exchange average rates. "
        "The applicable rate must be supplied for the relevant tax period."
    ),
    source_urls=(
        "https://www.zimra.co.zw/domestic-taxes/corporate/tax-rates",
        "https://www.zimra.co.zw/domestic-taxes/tax-payment-dates",
        "https://www.zimra.co.zw/frequently-asked-questions/1947-how-do-you-calculate-amounts-paid-on-quarterly-payment-dates-qpd",
        "https://www.zimra.co.zw/public-notices",
        "https://www.zimra.co.zw/domestic-taxes/2023-tax-years-average-auction-exchange-rates/2026",
    ),
    verified_at=date(2026, 12, 1),
    verification_basis=(
        "Official ZIMRA Public Notices 17, 36 & 58 of 2026 and corporate tax-rate "
        "publications reviewed by Twelve C engineering."
    ),
    rule_version="2026.2",
    notes=(
        "This is a software rule registry, not a ZIMRA certification. "
        "Re-verify before enabling a new tax year."
    ),
)

TAX_RULES_2025 = TaxRuleSet(
    tax_year=2025,
    effective_from=date(2025, 1, 1),
    effective_to=date(2025, 12, 31),
    corporate_tax_rate=Decimal("0.25"),
    aids_levy_rate=Decimal("0.03"),
    qpd_rules=MappingProxyType({
        1: QpdRule(1, Decimal("0.10"), "25 March"),
        2: QpdRule(2, Decimal("0.25"), "25 June"),
        3: QpdRule(3, Decimal("0.30"), "25 September"),
        4: QpdRule(4, Decimal("0.35"), "20 December"),
    }),
    foreign_currency_threshold=Decimal("0.50"),
    foreign_currency_rule=(
        "For the standard registry rule: more than 50% foreign-currency estimate "
        "uses the 50/50 basis; 50% or less uses the currency of trade."
    ),
    exchange_rate_source=(
        "Applicable ZIMRA tax-period exchange-rate publication; "
        "the actual rate must be supplied by the caller."
    ),
    source_urls=(
        "https://www.zimra.co.zw/domestic-taxes/tax-payment-dates",
        "https://www.zimra.co.zw/domestic-taxes/corporate/tax-rates",
        "https://www.zimra.co.zw/frequently-asked-questions/1947-how-do-you-calculate-amounts-paid-on-quarterly-payment-dates-qpd",
    ),
    verified_at=date(2026, 9, 23),
    verification_basis="Official ZIMRA standard QPD schedule and corporate tax-rate page.",
    rule_version="2025.1",
    notes=(
        "Historical compatibility rule. Do not treat this as proof that no "
        "2025 year-specific notice changed a date."
    ),
)


TAX_RULE_REGISTRY: Mapping[int, TaxRuleSet] = MappingProxyType({
    2025: TAX_RULES_2025,
    2026: TAX_RULES_2026,
})


class TaxRuleNotFoundError(ValueError):
    """Raised when Twelve C has no verified rule set for a requested tax year."""


MIN_SUPPORTED_TAX_YEAR = 2000
MAX_SUPPORTED_TAX_YEAR = 2100


def _carry_forward_rule_set(base: TaxRuleSet, tax_year: int) -> TaxRuleSet:
    return TaxRuleSet(
        tax_year=tax_year,
        effective_from=date(tax_year, 1, 1),
        effective_to=date(tax_year, 12, 31),
        corporate_tax_rate=base.corporate_tax_rate,
        aids_levy_rate=base.aids_levy_rate,
        qpd_rules=base.qpd_rules,
        foreign_currency_threshold=base.foreign_currency_threshold,
        foreign_currency_rule=base.foreign_currency_rule,
        exchange_rate_source=(
            f"Applicable ZIMRA exchange-rate publication for {tax_year}; "
            "the actual rate must be supplied by the caller."
        ),
        source_urls=base.source_urls,
        verified_at=base.verified_at,
        verification_basis=(
            f"Carry-forward of {base.rule_version} baseline rules for {tax_year} "
            "(not yet replaced with year-specific gazetted notices)."
        ),
        rule_version=f"{base.rule_version}-cf",
        notes=(
            f"Calculated using {base.rule_version} rules carried forward to {tax_year}. "
            "Update the rule registry if official rates or dates change."
        ),
    )


def get_tax_rules(tax_year: int) -> TaxRuleSet:
    if (
        isinstance(tax_year, bool)
        or not isinstance(tax_year, int)
        or not (MIN_SUPPORTED_TAX_YEAR <= tax_year <= MAX_SUPPORTED_TAX_YEAR)
    ):
        raise TaxRuleNotFoundError(
            f"Invalid tax year {tax_year}. Enter a whole tax year between "
            f"{MIN_SUPPORTED_TAX_YEAR} and {MAX_SUPPORTED_TAX_YEAR}."
        )
    if tax_year in TAX_RULE_REGISTRY:
        return TAX_RULE_REGISTRY[tax_year]
    if tax_year > max(TAX_RULE_REGISTRY):
        return _carry_forward_rule_set(TAX_RULE_REGISTRY[max(TAX_RULE_REGISTRY)], tax_year)
    return _carry_forward_rule_set(TAX_RULE_REGISTRY[min(TAX_RULE_REGISTRY)], tax_year)


def default_tax_year() -> int:
    current_year = date.today().year
    if MIN_SUPPORTED_TAX_YEAR <= current_year <= MAX_SUPPORTED_TAX_YEAR:
        return current_year
    return max(TAX_RULE_REGISTRY)


DEFAULT_TAX_RULES = TAX_RULES_2026
QUARTER_CUMULATIVE_PERCENTAGE = DEFAULT_TAX_RULES.qpd_cumulative_percentages
QUARTER_DUE_DATES = DEFAULT_TAX_RULES.qpd_payment_dates

# Taxpayer tax-rate categories and the separate special-QPD regime selector.
TAXPAYER_CATEGORIES = frozenset({
    "company_or_trust", "individual_trade", "pension_fund",
    "licensed_investor", "special_mining_lease", "mining_company_or_trust",
    "boot_bot_operator", "industrial_park_developer", "tourist_development_zone_operator",
    "manufacturing_exporter", "special_economic_zone_operator",
})

SPECIAL_QPD_CASES = frozenset({
    "standard", "migrated_transport_operator", "migrated_professional",
    "notice58_unregistered_trade",
})

NOTICE58_UNREGISTERED_TRADE_TYPES: Mapping[str, Decimal] = MappingProxyType({
    "spare_parts_dealer": Decimal("9000"),
    "car_dealer": Decimal("15000"),
    "groceries_kitchenware_merchandiser": Decimal("9000"),
    "fabric_merchandiser": Decimal("12000"),
    "clothing_merchandiser_or_boutique": Decimal("12000"),
    "hardware_operator": Decimal("15000"),
    "tourism_lodge": Decimal("5000"),
})

CORPORATE_TAXPAYER_CATEGORIES = frozenset({
    "company_or_trust", "pension_fund", "licensed_investor",
    "special_mining_lease", "mining_company_or_trust", "boot_bot_operator",
    "industrial_park_developer", "tourist_development_zone_operator",
    "manufacturing_exporter", "special_economic_zone_operator",
})

_PROFILE_REQUIRES_OPERATION_YEARS = frozenset({
    "licensed_investor", "boot_bot_operator", "industrial_park_developer",
    "tourist_development_zone_operator", "special_economic_zone_operator",
})

def validate_taxpayer_profile(
    tax_year: int,
    taxpayer_category: str = "company_or_trust",
    special_qpd_case: str = "standard",
    registered_with_zimra: bool = True,
    notice58_trade_type: str | None = None,
    years_in_operation: int | None = None,
    manufacturing_export_percent: float | None = None,
) -> None:
    """Validate a tax-rate category separately from the taxpayer's QPD regime."""
    if taxpayer_category not in TAXPAYER_CATEGORIES:
        raise ValueError(f"Unsupported taxpayer category: {taxpayer_category}")
    if special_qpd_case not in SPECIAL_QPD_CASES:
        raise ValueError(f"Unsupported QPD special case: {special_qpd_case}")
    get_tax_rules(tax_year)

    if special_qpd_case == "notice58_unregistered_trade":
        if tax_year < 2026:
            raise ValueError("Public Notice 58 fixed quarterly amounts apply from tax year 2026 onwards.")
        if registered_with_zimra:
            raise ValueError(
                "The Public Notice 58 fixed amount applies only where the trader has not applied "
                "for or obtained ZIMRA registration by the QPD due date."
            )
        if notice58_trade_type not in NOTICE58_UNREGISTERED_TRADE_TYPES:
            raise ValueError("Select the matching Public Notice 58 unregistered-trader category.")
        return

    if notice58_trade_type is not None:
        raise ValueError("A Notice 58 trader category is only used with its fixed-QPD regime.")
    if not registered_with_zimra and special_qpd_case not in {
        "migrated_transport_operator", "migrated_professional",
    }:
        raise ValueError(
            "This unregistered taxpayer category has no configured fixed QPD amount. "
            "Register or apply for ZIMRA registration, or obtain tax advice before calculating."
        )
    if special_qpd_case in {"migrated_transport_operator", "migrated_professional"} and tax_year < 2026:
        raise ValueError("The migrated self-assessment QPD cases apply from tax year 2026 onwards.")
    if tax_year < 2026 and taxpayer_category not in {
        "company_or_trust", "individual_trade", "mining_company_or_trust",
    }:
        raise ValueError(f"The {taxpayer_category} rate is not configured for tax year {tax_year}.")
    if taxpayer_category in _PROFILE_REQUIRES_OPERATION_YEARS:
        if isinstance(years_in_operation, bool) or not isinstance(years_in_operation, int) or not 1 <= years_in_operation <= 100:
            raise ValueError("Enter the number of years in operation for this taxpayer category.")
    if taxpayer_category == "manufacturing_exporter":
        if (
            manufacturing_export_percent is None
            or isinstance(manufacturing_export_percent, bool)
            or not 0 <= float(manufacturing_export_percent) <= 100
        ):
            raise ValueError("Enter the percentage of the manufacturer's output exported.")
    elif manufacturing_export_percent is not None:
        raise ValueError("Export percentage is only used for a manufacturing exporter.")

def resolve_taxpayer_tax_rate(
    tax_year: int,
    taxpayer_category: str = "company_or_trust",
    special_qpd_case: str = "standard",
    registered_with_zimra: bool = True,
    notice58_trade_type: str | None = None,
    years_in_operation: int | None = None,
    manufacturing_export_percent: float | None = None,
) -> Decimal:
    """Return the tax rate published for a validated taxpayer profile."""
    validate_taxpayer_profile(
        tax_year, taxpayer_category, special_qpd_case, registered_with_zimra,
        notice58_trade_type, years_in_operation, manufacturing_export_percent,
    )
    if special_qpd_case == "notice58_unregistered_trade":
        raise ValueError("This taxpayer uses a fixed quarterly amount, not a profit-based tax rate.")
    fixed_rates = {
        "company_or_trust": Decimal("0.25"),
        "individual_trade": Decimal("0.25"),
        "pension_fund": Decimal("0.15"),
        "special_mining_lease": Decimal("0.15"),
        "mining_company_or_trust": Decimal("0.25"),
    }
    if taxpayer_category in fixed_rates:
        return fixed_rates[taxpayer_category]
    years = int(years_in_operation or 0)
    if taxpayer_category == "licensed_investor":
        return Decimal("0") if years <= 5 else Decimal("0.25")
    if taxpayer_category == "boot_bot_operator":
        if years <= 5:
            return Decimal("0")
        if years <= 10:
            return Decimal("0.15")
        raise ValueError("The BOOT/BOT rate beyond the second five-year period is not configured; obtain a reviewed rate before calculating.")
    if taxpayer_category in {"industrial_park_developer", "tourist_development_zone_operator"}:
        return Decimal("0") if years <= 5 else Decimal("0.25")
    if taxpayer_category == "special_economic_zone_operator":
        return Decimal("0") if years <= 5 else Decimal("0.15")
    if taxpayer_category == "manufacturing_exporter":
        export_percent = Decimal(str(manufacturing_export_percent))
        if export_percent >= 51:
            return Decimal("0.15")
        if export_percent >= 41:
            return Decimal("0.175")
        if export_percent >= 30:
            return Decimal("0.20")
        return Decimal("0.25")
    raise ValueError(f"No verified rate is configured for taxpayer category: {taxpayer_category}")

def get_notice58_fixed_qpd_amount(
    tax_year: int,
    special_qpd_case: str,
    registered_with_zimra: bool,
    notice58_trade_type: str | None,
) -> Decimal | None:
    validate_taxpayer_profile(
        tax_year, "individual_trade", special_qpd_case, registered_with_zimra, notice58_trade_type,
    )
    if special_qpd_case != "notice58_unregistered_trade":
        return None
    return NOTICE58_UNREGISTERED_TRADE_TYPES[notice58_trade_type]
