from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field, model_validator

from zimra_qpd.tax_rules import DEFAULT_TAX_RULES, default_tax_year, validate_taxpayer_profile


class BusinessCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    default_exchange_rate: float = Field(default=26.8, gt=0)
    default_tax_rate: float = Field(default=float(DEFAULT_TAX_RULES.corporate_tax_rate), ge=0, le=1)
    default_aids_levy_rate: float = Field(default=float(DEFAULT_TAX_RULES.aids_levy_rate), ge=0, le=1)
    taxpayer_category: str = Field(default="company_or_trust", max_length=64)
    special_qpd_case: str = Field(default="standard", max_length=64)
    registered_with_zimra: bool = True
    notice58_trade_type: str | None = Field(default=None, max_length=64)
    years_in_operation: int | None = Field(default=None, ge=1, le=100)
    manufacturing_export_percent: float | None = Field(default=None, ge=0, le=100)
    wp_firm_name: str | None = Field(default=None, max_length=120)
    wp_tin_number: str | None = Field(default=None, max_length=60)
    wp_client_ref: str | None = Field(default=None, max_length=60)
    wp_prepared_by: str | None = Field(default=None, max_length=120)
    wp_reviewed_by: str | None = Field(default=None, max_length=120)

    @model_validator(mode="after")
    def validate_profile(self):
        validate_taxpayer_profile(default_tax_year(), self.taxpayer_category, self.special_qpd_case, self.registered_with_zimra, self.notice58_trade_type, self.years_in_operation, self.manufacturing_export_percent)
        return self


class BusinessUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    default_exchange_rate: float | None = Field(default=None, gt=0)
    default_tax_rate: float | None = Field(default=None, ge=0, le=1)
    default_aids_levy_rate: float | None = Field(default=None, ge=0, le=1)
    taxpayer_category: str | None = Field(default=None, max_length=64)
    special_qpd_case: str | None = Field(default=None, max_length=64)
    registered_with_zimra: bool | None = None
    notice58_trade_type: str | None = Field(default=None, max_length=64)
    years_in_operation: int | None = Field(default=None, ge=1, le=100)
    manufacturing_export_percent: float | None = Field(default=None, ge=0, le=100)
    wp_firm_name: str | None = Field(default=None, max_length=120)
    wp_tin_number: str | None = Field(default=None, max_length=60)
    wp_client_ref: str | None = Field(default=None, max_length=60)
    wp_prepared_by: str | None = Field(default=None, max_length=120)
    wp_reviewed_by: str | None = Field(default=None, max_length=120)


class BusinessOut(BaseModel):
    id: uuid.UUID
    name: str
    default_exchange_rate: float
    default_tax_rate: float
    default_aids_levy_rate: float
    taxpayer_category: str
    special_qpd_case: str
    registered_with_zimra: bool
    notice58_trade_type: str | None
    years_in_operation: int | None
    manufacturing_export_percent: float | None
    wp_firm_name: str | None = None
    wp_tin_number: str | None = None
    wp_client_ref: str | None = None
    wp_prepared_by: str | None = None
    wp_reviewed_by: str | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}
