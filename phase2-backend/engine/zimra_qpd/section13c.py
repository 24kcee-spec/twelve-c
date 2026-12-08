"""Section 13C Finance Act 2025 qualifying-expenditure validation and statutory cap."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext

from .tax_rules import CORPORATE_TAXPAYER_CATEGORIES

_CENTS = Decimal("0.01")
_USD_CAP = Decimal("10000")

def _d(value: Decimal | float | int | str) -> Decimal:
    if isinstance(value, bool):
        raise ValueError("Boolean values are not valid numeric monetary inputs.")
    if isinstance(value, Decimal):
        d = value
    else:
        try:
            d = Decimal(str(value))
        except (InvalidOperation, ValueError, TypeError) as exc:
            raise ValueError(f"Invalid numeric value: {value!r}") from exc
    if not d.is_finite():
        raise ValueError(f"Non-finite numeric value is not allowed: {value!r}")
    return d

def _money(value: Decimal) -> Decimal:
    return value.quantize(_CENTS, rounding=ROUND_HALF_UP)

@dataclass(frozen=True)
class Section13CCredit:
    eligible_expenditure_usd: Decimal
    eligible_expenditure_zig: Decimal
    brought_forward_usd: Decimal
    brought_forward_zig: Decimal

def calculate_section13c_credit(
    *,
    tax_year: int,
    taxpayer_category: str,
    corporate_taxpayer_confirmed: bool,
    registered_with_zimra: bool,
    special_qpd_case: str,
    expenditure_usd: Decimal | float | int | str,
    expenditure_zig: Decimal | float | int | str,
    exchange_rate: Decimal | float | int | str,
    activity_type: str | None = None,
    programme_name: str | None = None,
    programme_registration_reference: str | None = None,
    rural_location: str | None = None,
    rural_academy_qualification_confirmed: bool = False,
    expenditure_date: str | None = None,
    prior_year_tax_compliant: bool = False,
    nssa_compliant: bool = False,
    evidence_reference: str | None = None,
    exchange_rate_source: str | None = ...,
    brought_forward_usd: Decimal | float | int | str = 0,
    brought_forward_zig: Decimal | float | int | str = 0,
    brought_forward_tax_year: int | None = None,
    brought_forward_reference: str | None = None,
) -> Section13CCredit:
    """Validate the claimant and qualifying spend; apply the USD 10,000 ceiling.

    Legacy sports_expenditure_credit_* API names represent qualifying
    expenditure incurred in the selected year, not a user-entered credit.
    Current-year spend is capped here; a substantiated prior-year balance is
    kept separate so it is not counted against the new year's expenditure cap.
    """
    with localcontext() as ctx:
        ctx.prec = 50
        spend_usd = _d(expenditure_usd)
        spend_zig = _d(expenditure_zig)
        opening_usd = _d(brought_forward_usd)
        opening_zig = _d(brought_forward_zig)
        rate = _d(exchange_rate)
        values = (spend_usd, spend_zig, opening_usd, opening_zig)
        if any(value < 0 for value in values):
            raise ValueError("Section 13C expenditure and brought-forward balances cannot be negative.")
        if rate <= 0:
            raise ValueError("A positive exchange rate is required to apply the Section 13C USD cap.")
        if not any(value > 0 for value in values):
            return Section13CCredit(Decimal("0.00"), Decimal("0.00"), Decimal("0.00"), Decimal("0.00"))
        if isinstance(tax_year, bool) or not isinstance(tax_year, int):
            raise ValueError("tax_year must be a valid integer tax year.")
        if tax_year < 2026:
            raise ValueError("Section 13C is available from the 2026 year of assessment.")
        if taxpayer_category not in CORPORATE_TAXPAYER_CATEGORIES or not corporate_taxpayer_confirmed:
            raise ValueError("Section 13C is only available to a corporate entity paying corporate tax on trade or investment income.")
        if not registered_with_zimra or special_qpd_case == "notice58_unregistered_trade":
            raise ValueError("Section 13C requires a registered taxpayer and cannot be claimed by a fixed-QPD unregistered trader.")
        if not prior_year_tax_compliant:
            raise ValueError("Confirm that the taxpayer was tax compliant for the preceding year of assessment.")
        if not nssa_compliant:
            raise ValueError("Confirm compliance with the applicable National Social Security Act requirements.")

        if opening_usd > 0 or opening_zig > 0:
            if tax_year == 2026:
                raise ValueError("No Section 13C balance can be brought forward into the first eligible year, 2026.")
            if isinstance(brought_forward_tax_year, bool) or brought_forward_tax_year != tax_year - 1:
                raise ValueError("A Section 13C balance may only be brought forward from the immediately preceding tax year.")
            if not (brought_forward_reference or "").strip():
                raise ValueError("Enter the prior-year tax working-paper reference supporting the Section 13C balance.")
        if spend_usd > 0 or spend_zig > 0:
            if activity_type not in {"rural_sports_academy", "registered_youth_development_programme"}:
                raise ValueError("Select a rural sports academy or a registered youth development programme.")
            if not (programme_name or "").strip():
                raise ValueError("Enter the name of the rural sports academy or youth development programme.")
            if activity_type == "rural_sports_academy":
                if not (rural_location or "").strip():
                    raise ValueError("Enter the Rural District Council area where the sports academy is located.")
                if not rural_academy_qualification_confirmed:
                    raise ValueError("Confirm that the academy is located in a Rural District Council area and systematically trains, educates or develops athletes.")
            if activity_type == "registered_youth_development_programme" and not (programme_registration_reference or "").strip():
                raise ValueError("Enter the Sports and Recreation Commission registration reference for the youth development programme.")
            if not (evidence_reference or "").strip():
                raise ValueError("Enter a reference for evidence of qualifying expenditure furnished or retained for the Commissioner.")
            if spend_zig > 0 and exchange_rate_source is not ... and not (exchange_rate_source or "").strip():
                raise ValueError("Enter the exchange-rate source used to convert ZiG qualifying expenditure against the US$10,000 cap.")
            try:
                incurred = date.fromisoformat((expenditure_date or "").strip())
            except ValueError as exc:
                raise ValueError("Enter the date qualifying expenditure was incurred (YYYY-MM-DD).") from exc
            if incurred.year != tax_year:
                raise ValueError("Qualifying Section 13C expenditure must have been incurred in the year of assessment being claimed.")
        total_usd_equivalent = spend_usd + spend_zig / rate
        factor = _USD_CAP / total_usd_equivalent if total_usd_equivalent > _USD_CAP else Decimal("1")
        eligible_usd = _money(spend_usd * factor)
        eligible_zig = _money(spend_zig * factor)
        # Rounding must not allow the USD-equivalent eligible amount to exceed the cap.
        excess = eligible_usd + eligible_zig / rate - _USD_CAP
        if excess > 0:
            eligible_usd = _money(max(Decimal("0"), eligible_usd - min(eligible_usd, excess)))
            excess = eligible_usd + eligible_zig / rate - _USD_CAP
            if excess > 0:
                eligible_zig = _money(max(Decimal("0"), eligible_zig - excess * rate))
        return Section13CCredit(
            eligible_expenditure_usd=eligible_usd,
            eligible_expenditure_zig=eligible_zig,
            brought_forward_usd=_money(opening_usd),
            brought_forward_zig=_money(opening_zig),
        )
