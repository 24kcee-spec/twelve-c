"""
QPD capital allowance register helper.

The register computes Special Initial Allowance (SIA) only, at 25% per
year for up to four years for assets that qualify and where the election
is validly made in the acquisition year.

For non-SIA assets, the Fourth Schedule paragraph 7 allowance is the
amount the Commissioner-General considers reasonable having regard to
diminution in value. There is no universal percentage suitable for this
application. Twelve C deliberately returns zero for non-SIA assets and
requires the supported wear-and-tear amount to be entered manually in
the calculation's Capital allowances field.
"""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from enum import Enum

from .calculator import _d, _money


class AssetCategory(str, Enum):
    COMMERCIAL_BUILDING = "commercial_building"
    INDUSTRIAL_FARM_BUILDING = "industrial_farm_building"
    MOTOR_VEHICLE = "motor_vehicle"
    MACHINERY_OTHER = "machinery_other"


# Kept as an empty compatibility export. Do not invent universal
# non-SIA rates; paragraph 7 calls for an amount determined by the
# Commissioner-General by reference to diminution in value.
WEAR_AND_TEAR_RATES: dict[AssetCategory, Decimal] = {}

SIA_RATE = Decimal("0.25")
SIA_YEARS = 4


@dataclass
class CapitalAsset:
    description: str
    category: AssetCategory
    cost: float
    year_acquired: int
    elect_sia: bool = False


def compute_capital_allowance(asset: CapitalAsset, tax_year: int) -> float:
    """
    Calculate SIA for one qualifying asset and year.

    Non-SIA wear-and-tear is intentionally not automated: use an amount
    supported by the current law/Commissioner's determination instead.
    """
    years_since_acquisition = tax_year - asset.year_acquired
    if years_since_acquisition < 0:
        return 0.0

    cost = _d(asset.cost)
    if cost <= 0:
        return 0.0

    if not asset.elect_sia:
        return 0.0
    if years_since_acquisition < SIA_YEARS:
        return _money(cost * SIA_RATE)
    return 0.0


def compute_total_capital_allowances(assets: list[CapitalAsset], tax_year: int) -> float:
    total = Decimal("0")
    for asset in assets:
        total += _d(compute_capital_allowance(asset, tax_year))
    return float(total)
