from __future__ import annotations

import pytest

pytestmark = pytest.mark.asyncio

VALID_PASSWORD = "Str0ngPassw0rd!"


from tests.conftest import SENT_CODES

async def _auth_headers(client, email="biz@example.com"):
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    code = SENT_CODES[email]
    await client.post("/auth/verify-email", json={"email": email, "code": code})
    r = await client.post("/auth/login", json={"email": email, "password": VALID_PASSWORD})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def test_business_crud_and_ownership_isolation(client):
    headers_a = await _auth_headers(client, "owner-a@example.com")
    headers_b = await _auth_headers(client, "owner-b@example.com")

    r = await client.post("/businesses", headers=headers_a, json={"name": "Acme Ltd"})
    assert r.status_code == 201
    business_id = r.json()["id"]

    # Owner B must not see or reach owner A's business.
    r = await client.get(f"/businesses/{business_id}", headers=headers_b)
    assert r.status_code == 404

    r = await client.get("/businesses", headers=headers_a)
    assert len(r.json()) == 1

    r = await client.patch(f"/businesses/{business_id}", headers=headers_a, json={"name": "Acme Holdings"})
    assert r.status_code == 200
    assert r.json()["name"] == "Acme Holdings"


async def test_qpd_calculation_matches_engine_schedule_split(client):
    headers = await _auth_headers(client)
    r = await client.post("/businesses", headers=headers, json={"name": "Test Co", "default_exchange_rate": 26.8})
    business_id = r.json()["id"]

    payload = {
        "tax_year": 2026,
        "quarter_label": "Q1",
        "exchange_rate": 26.8,
        "usd_sales": 100000,
        "zig_sales": 500000,
        "usd_expenses": {"cost_of_sales": 30000, "salaries": 10000, "other_expenses": 5000, "capital_allowances": 2000},
        "zig_expenses": {"cost_of_sales": 100000, "salaries": 50000, "other_expenses": 20000, "capital_allowances": 0},
    }
    r = await client.post(f"/businesses/{business_id}/qpd-calculations", headers=headers, json=payload)
    assert r.status_code == 201, r.text
    calc = r.json()
    assert calc["result_json"]["total_tax_usd"] > 0
    assert len(calc["result_json"]["schedule"]) == 4
    # 10/25/30/35 split of total_tax should reproduce the ZIMRA QPD schedule.
    total_usd = calc["result_json"]["total_tax_usd"]
    from decimal import Decimal, ROUND_HALF_UP
    expected_q1 = float(
        (Decimal(str(total_usd)) * Decimal("0.10")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    )
    assert calc["result_json"]["schedule"][0]["usd"] == expected_q1
    # POST /payments (editing the flat-schedule projection) was removed
    # this session - see test_qpd_reconciliation.py's
    # test_confirmed_payment_propagates_into_next_quarters_calculation for
    # the endpoint that replaced it (POST /confirm-payment).


async def test_qpd_calculation_requires_ownership(client):
    headers_a = await _auth_headers(client, "qpd-a@example.com")
    headers_b = await _auth_headers(client, "qpd-b@example.com")

    r = await client.post("/businesses", headers=headers_a, json={"name": "A Co"})
    business_id = r.json()["id"]

    payload = {"tax_year": 2026, "quarter_label": "Q1", "exchange_rate": 26.8, "usd_sales": 1000, "zig_sales": 0}
    r = await client.post(f"/businesses/{business_id}/qpd-calculations", headers=headers_b, json=payload)
    assert r.status_code == 404


async def test_qpd_requires_a_manual_exchange_rate(client):
    headers = await _auth_headers(client, "manual-rate-required@example.com")
    business = await client.post("/businesses", headers=headers, json={"name": "Manual Rate Co"})
    business_id = business.json()["id"]
    response = await client.post(
        f"/businesses/{business_id}/qpd-calculations",
        headers=headers,
        json={
            "tax_year": 2026,
            "quarter_label": "Q1",
            "usd_sales": 1000,
            "zig_sales": 0,
        },
    )
    assert response.status_code == 422


async def test_backend_rejects_invalid_tax_year_and_carries_forward_future_year(client):
    headers = await _auth_headers(client, "unsupported-year@example.com")
    business = await client.post("/businesses", headers=headers, json={"name": "Multi Year Co"})
    business_id = business.json()["id"]
    bad = await client.post(
        f"/businesses/{business_id}/qpd-calculations",
        headers=headers,
        json={
            "tax_year": 1999,
            "quarter_label": "Q1",
            "exchange_rate": 26.8,
            "usd_sales": 1000,
            "zig_sales": 0,
        },
    )
    assert bad.status_code == 422
    assert "2000 and 2100" in bad.json()["detail"]

    ok = await client.post(
        f"/businesses/{business_id}/qpd-calculations",
        headers=headers,
        json={
            "tax_year": 2027,
            "quarter_label": "Q1",
            "exchange_rate": 26.8,
            "usd_sales": 10000,
            "zig_sales": 0,
        },
    )
    assert ok.status_code == 201
    assert ok.json()["result_json"]["rule_version"] == "2026.2-cf"


async def test_withholding_credit_requires_a_certificate_reference(client):
    headers = await _auth_headers(client, "withholding-ref@example.com")
    business_response = await client.post("/businesses", headers=headers, json={"name": "Withholding Co"})
    business_id = business_response.json()["id"]
    payload = {
        "tax_year": 2026,
        "quarter_label": "Q1",
        "quarter": 1,
        "exchange_rate": 26.8,
        "usd_sales": 10000,
        "zig_sales": 0,
        "usd_expenses": {},
        "zig_expenses": {},
        "withholding_credits_usd": 100,
    }
    missing_reference = await client.post(
        f"/businesses/{business_id}/qpd-calculations", headers=headers, json=payload
    )
    assert missing_reference.status_code == 422
    payload["withholding_credit_reference"] = "WHT-CERT-2026-001"
    with_reference = await client.post(
        f"/businesses/{business_id}/qpd-calculations", headers=headers, json=payload
    )
    assert with_reference.status_code == 201, with_reference.text
    assert with_reference.json()["input_json"]["withholding_credit_reference"] == "WHT-CERT-2026-001"


async def test_section_13c_sports_credit_is_applied_before_aids_levy(client):
    headers = await _auth_headers(client, "sports-credit@example.com")
    business_response = await client.post("/businesses", headers=headers, json={"name": "Sports Credit Co"})
    business_id = business_response.json()["id"]
    payload = {
        "tax_year": 2026, "quarter_label": "Q1", "quarter": 1, "exchange_rate": 26.8,
        "usd_sales": 100000, "zig_sales": 0, "usd_expenses": {}, "zig_expenses": {},
        "sports_expenditure_credit_usd": 1000,
        "sports_activity_type": "registered_youth_development_programme",
        "sports_programme_name": "Community Youth Sports Programme",
        "sports_programme_registration_reference": "SRC-REG-2026-001",
        "sports_expenditure_date": "2026-07-15",
        "sports_prior_year_tax_compliant": True, "sports_nssa_compliant": True,
        "sports_evidence_reference": "INV-SPORT-001", "sports_corporate_taxpayer_confirmed": True,
    }
    response = await client.post(f"/businesses/{business_id}/qpd-calculations", headers=headers, json=payload)
    assert response.status_code == 201, response.text
    result = response.json()["result_json"]
    assert result["sports_credit_eligible_usd"] == 1000
    assert result["sports_credit_applied_usd"] == 1000
    assert result["sports_credit_carried_forward_usd"] == 0
    assert result["tax_payable_usd"] == pytest.approx(11500)
    assert result["aids_levy_usd"] == pytest.approx(345)
    assert result["total_tax_usd"] == pytest.approx(11845)


async def test_section_13c_credit_in_a_current_year_assessed_loss_is_added_to_loss(client):
    headers = await _auth_headers(client, "sports-loss@example.com")
    business_response = await client.post("/businesses", headers=headers, json={"name": "Sports Loss Co"})
    business_id = business_response.json()["id"]
    payload = {
        "tax_year": 2026, "quarter_label": "Q1", "quarter": 1, "exchange_rate": 26.8,
        "usd_sales": 1000, "zig_sales": 0, "usd_expenses": {"cost_of_sales": 2000}, "zig_expenses": {},
        "sports_expenditure_credit_usd": 100,
        "sports_activity_type": "registered_youth_development_programme",
        "sports_programme_name": "Community Youth Sports Programme",
        "sports_programme_registration_reference": "SRC-REG-2026-001",
        "sports_expenditure_date": "2026-07-15",
        "sports_prior_year_tax_compliant": True, "sports_nssa_compliant": True,
        "sports_evidence_reference": "INV-SPORT-002", "sports_corporate_taxpayer_confirmed": True,
    }
    response = await client.post(f"/businesses/{business_id}/qpd-calculations", headers=headers, json=payload)
    assert response.status_code == 201, response.text
    result = response.json()["result_json"]
    assert result["sports_credit_applied_usd"] == 0
    assert result["sports_credit_carried_forward_usd"] == 0
    assert result["sports_credit_added_to_assessed_loss_usd"] == 100
    assert result["tax_payable_usd"] == 0 and result["aids_levy_usd"] == 0


async def test_section_13c_caps_current_year_expenditure_at_usd_10000_equivalent(client):
    headers = await _auth_headers(client, "sports-credit-validation@example.com")
    business_response = await client.post("/businesses", headers=headers, json={"name": "Credit Validation Co"})
    business_id = business_response.json()["id"]
    payload = {
        "tax_year": 2026, "quarter_label": "Q1", "quarter": 1, "exchange_rate": 26.8,
        "usd_sales": 100000, "zig_sales": 0, "usd_expenses": {}, "zig_expenses": {},
        "sports_expenditure_credit_usd": 15000,
        "sports_activity_type": "registered_youth_development_programme",
        "sports_programme_name": "Community Youth Sports Programme",
        "sports_programme_registration_reference": "SRC-REG-2026-001",
        "sports_expenditure_date": "2026-07-15",
        "sports_prior_year_tax_compliant": True, "sports_nssa_compliant": True,
        "sports_evidence_reference": "INV-SPORT-003", "sports_corporate_taxpayer_confirmed": True,
    }
    capped = await client.post(f"/businesses/{business_id}/qpd-calculations", headers=headers, json=payload)
    assert capped.status_code == 201, capped.text
    result = capped.json()["result_json"]
    assert result["sports_credit_eligible_usd"] == 10000
    assert result["sports_credit_applied_usd"] == 10000
    assert result["aids_levy_usd"] == pytest.approx(75)
    old_year = await client.post(f"/businesses/{business_id}/qpd-calculations", headers=headers, json={**payload, "tax_year": 2025, "sports_expenditure_credit_usd": 1, "sports_expenditure_date": "2025-07-15"})
    assert old_year.status_code == 422


async def test_notice58_fixed_qpd_is_distinct_from_migrated_self_assessment(client):
    headers = await _auth_headers(client, "notice58@example.com")
    fixed = await client.post("/businesses", headers=headers, json={"name": "Unregistered Spare Parts", "special_qpd_case": "notice58_unregistered_trade", "registered_with_zimra": False, "notice58_trade_type": "spare_parts_dealer"})
    assert fixed.status_code == 201, fixed.text
    fixed_id = fixed.json()["id"]
    response = await client.post(f"/businesses/{fixed_id}/qpd-calculations", headers=headers, json={"tax_year": 2026, "quarter_label": "Q2", "quarter": 2, "exchange_rate": 26.8, "usd_sales": 0, "zig_sales": 0})
    assert response.status_code == 201, response.text
    result = response.json()["result_json"]
    assert result["rule_mode"] == "notice58_fixed_quarterly"
    assert result["net_payable_usd"] == 18000
    migrated = await client.post("/businesses", headers=headers, json={"name": "Migrated Professional", "taxpayer_category": "individual_trade", "special_qpd_case": "migrated_professional"})
    assert migrated.status_code == 201, migrated.text
    migrated_id = migrated.json()["id"]
    migrated_calc = await client.post(f"/businesses/{migrated_id}/qpd-calculations", headers=headers, json={"tax_year": 2026, "quarter_label": "Q1", "quarter": 1, "exchange_rate": 26.8, "usd_sales": 100000, "zig_sales": 0})
    assert migrated_calc.status_code == 201, migrated_calc.text
    assert migrated_calc.json()["result_json"]["rule_mode"] == "50_50_basis"



async def test_delete_business_cascades_calculations_and_assets(client):
    """Regression test: deleting a business with saved QPD calculations and
    capital assets must actually succeed (204), not 500. This is what was
    silently broken - the ORM cascade wasn't the problem in SQLite, but this
    test locks in the passive_deletes fix so it can never regress here."""
    headers = await _auth_headers(client, "delete-me@example.com")

    r = await client.post("/businesses", headers=headers, json={"name": "Doomed Co"})
    assert r.status_code == 201
    business_id = r.json()["id"]

    calc_payload = {
        "tax_year": 2026,
        "quarter_label": "Q1",
        "exchange_rate": 26.8,
        "usd_sales": 1000,
        "zig_sales": 0,
        "usd_expenses": {"cost_of_sales": 0, "salaries": 0, "other_expenses": 0, "capital_allowances": 0},
        "zig_expenses": {"cost_of_sales": 0, "salaries": 0, "other_expenses": 0, "capital_allowances": 0},
    }
    r = await client.post(f"/businesses/{business_id}/qpd-calculations", headers=headers, json=calc_payload)
    assert r.status_code == 201, r.text

    asset_payload = {
        "description": "Delivery van",
        "category": "motor_vehicle",
        "cost_usd": 15000,
        "cost_zig": 0,
        "year_acquired": 2026,
        "elect_sia": False,
    }
    r = await client.post(f"/businesses/{business_id}/assets", headers=headers, json=asset_payload)
    assert r.status_code == 201, r.text

    r = await client.delete(f"/businesses/{business_id}", headers=headers)
    assert r.status_code == 204, r.text

    r = await client.get(f"/businesses/{business_id}", headers=headers)
    assert r.status_code == 404

    r = await client.get("/businesses", headers=headers)
    assert r.json() == []


async def test_delete_account_cascades_everything(client):
    """Regression test for the same class of bug on account deletion, which
    shares the identical cascade pattern one level up (User -> Business ->
    calculations/assets)."""
    headers = await _auth_headers(client, "delete-account@example.com")

    r = await client.post("/businesses", headers=headers, json={"name": "Also Doomed Co"})
    business_id = r.json()["id"]
    calc_payload = {"tax_year": 2026, "quarter_label": "Q1", "exchange_rate": 26.8, "usd_sales": 500, "zig_sales": 0}
    r = await client.post(f"/businesses/{business_id}/qpd-calculations", headers=headers, json=calc_payload)
    assert r.status_code == 201, r.text

    r = await client.request(
        "DELETE", "/auth/me", headers=headers, json={"password": VALID_PASSWORD}
    )
    assert r.status_code == 204, r.text

    r = await client.get("/businesses", headers=headers)
    assert r.status_code == 401