from __future__ import annotations

import pytest

from tests.conftest import SENT_CODES

pytestmark = pytest.mark.asyncio

VALID_PASSWORD = "Str0ngPassw0rd!"


async def _auth_headers(client, email: str = "ledger@example.com"):
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    code = SENT_CODES[email]
    await client.post("/auth/verify-email", json={"email": email, "code": code})
    res = await client.post("/auth/login", json={"email": email, "password": VALID_PASSWORD})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


async def test_payments_ledger_reversals_revision_supersession_and_void(client):
    headers = await _auth_headers(client, "ledger-flow@example.com")
    biz_res = await client.post(
        "/businesses",
        headers=headers,
        json={"name": "Ledger Revisions Co", "default_exchange_rate": 26.8},
    )
    assert biz_res.status_code == 201
    business_id = biz_res.json()["id"]

    # Unpaid active calculation can be deleted cleanly (204)
    unpaid_res = await client.post(
        f"/businesses/{business_id}/qpd-calculations",
        headers=headers,
        json={
            "tax_year": 2026,
            "quarter_label": "Q1",
            "quarter": 1,
            "exchange_rate": 26.8,
            "usd_sales": 20000,
            "zig_sales": 0,
        },
    )
    assert unpaid_res.status_code == 201
    unpaid_id = unpaid_res.json()["id"]
    del_unpaid = await client.delete(
        f"/businesses/{business_id}/qpd-calculations/{unpaid_id}",
        headers=headers,
    )
    assert del_unpaid.status_code == 204

    # Create active Q1 calculation and record dated payment + partial reversal
    c1_res = await client.post(
        f"/businesses/{business_id}/qpd-calculations",
        headers=headers,
        json={
            "tax_year": 2026,
            "quarter_label": "Q1",
            "quarter": 1,
            "exchange_rate": 26.8,
            "usd_sales": 100000,
            "zig_sales": 0,
            "usd_expenses": {"cost_of_sales": 20000},
        },
    )
    assert c1_res.status_code == 201
    c1_id = c1_res.json()["id"]
    assert c1_res.json()["status"] == "active"

    p1 = await client.post(
        f"/businesses/{business_id}/qpd-calculations/{c1_id}/payments",
        headers=headers,
        json={
            "payment_date": "2026-03-24",
            "currency": "USD",
            "amount": 500,
            "reference": "PRN-1001",
            "evidence_reference": "RCPT-1001",
        },
    )
    assert p1.status_code == 201

    # Reversal exceeding paid USD is rejected with 422
    bad_rev = await client.post(
        f"/businesses/{business_id}/qpd-calculations/{c1_id}/payments",
        headers=headers,
        json={
            "payment_date": "2026-03-25",
            "currency": "USD",
            "amount": 600,
            "is_reversal": True,
            "reference": "REV-OVER",
        },
    )
    assert bad_rev.status_code == 422

    # Valid reversal succeeds
    ok_rev = await client.post(
        f"/businesses/{business_id}/qpd-calculations/{c1_id}/payments",
        headers=headers,
        json={
            "payment_date": "2026-03-25",
            "currency": "USD",
            "amount": 100,
            "is_reversal": True,
            "reference": "REV-1001",
        },
    )
    assert ok_rev.status_code == 201

    # Deleting a paid calculation returns 409 Conflict
    del_paid = await client.delete(
        f"/businesses/{business_id}/qpd-calculations/{c1_id}",
        headers=headers,
    )
    assert del_paid.status_code == 409

    # Revising same quarter atomically supersedes c1 and carries payments onto c2
    c2_res = await client.post(
        f"/businesses/{business_id}/qpd-calculations",
        headers=headers,
        json={
            "tax_year": 2026,
            "quarter_label": "Q1 Revised",
            "quarter": 1,
            "exchange_rate": 26.8,
            "usd_sales": 120000,
            "zig_sales": 0,
            "usd_expenses": {"cost_of_sales": 20000},
        },
    )
    assert c2_res.status_code == 201
    c2 = c2_res.json()
    assert c2["status"] == "active"
    assert c2["actual_usd_paid"] == 400
    assert len(c2["payments"]) == 2

    old_c1 = await client.get(
        f"/businesses/{business_id}/qpd-calculations/{c1_id}",
        headers=headers,
    )
    assert old_c1.status_code == 200
    assert old_c1.json()["status"] == "superseded"
    assert old_c1.json()["superseded_by_id"] == c2["id"]

    # Deleting superseded row also returns 409 Conflict
    del_sup = await client.delete(
        f"/businesses/{business_id}/qpd-calculations/{c1_id}",
        headers=headers,
    )
    assert del_sup.status_code == 409

    # Voiding active calculation preserves audit record and excludes from compliance
    void_res = await client.post(
        f"/businesses/{business_id}/qpd-calculations/{c2['id']}/void",
        headers=headers,
    )
    assert void_res.status_code == 200
    assert void_res.json()["status"] == "voided"

    comp_res = await client.get(
        f"/businesses/{business_id}/compliance?tax_year=2026",
        headers=headers,
    )
    assert comp_res.status_code == 200
    assert comp_res.json()["has_data"] is False

    # Double-void or voiding superseded row returns 409 Conflict
    assert (await client.post(f"/businesses/{business_id}/qpd-calculations/{c2['id']}/void", headers=headers)).status_code == 409
    assert (await client.post(f"/businesses/{business_id}/qpd-calculations/{c1_id}/void", headers=headers)).status_code == 409
    assert c2["id"]
    assert void_res.json().get("voided_at") is not None


async def test_payment_idempotency_lineage_filters_and_fail_closed_email(client, monkeypatch):
    headers = await _auth_headers(client, "idem-lineage@example.com")
    biz_res = await client.post(
        "/businesses",
        headers=headers,
        json={"name": "Lineage Co", "default_exchange_rate": 26.8},
    )
    assert biz_res.status_code == 201
    business_id = biz_res.json()["id"]

    c1_res = await client.post(
        f"/businesses/{business_id}/qpd-calculations",
        headers=headers,
        json={"tax_year": 2026, "quarter_label": "Q1", "quarter": 1, "exchange_rate": 26.8, "usd_sales": 80000, "zig_sales": 0},
    )
    assert c1_res.status_code == 201
    c1 = c1_res.json()

    # Header and body idempotency deduplicate retries
    p1 = await client.post(
        f"/businesses/{business_id}/qpd-calculations/{c1['id']}/payments",
        headers={**headers, "Idempotency-Key": "pay-key-1"},
        json={"payment_date": "2026-03-24", "currency": "USD", "amount": 250, "reference": "PRN-1"},
    )
    assert p1.status_code == 201
    assert p1.json()["is_date_inferred"] is False
    p1_dup = await client.post(
        f"/businesses/{business_id}/qpd-calculations/{c1['id']}/payments",
        headers={**headers, "Idempotency-Key": "pay-key-1"},
        json={"payment_date": "2026-03-24", "currency": "USD", "amount": 250, "reference": "PRN-1"},
    )
    assert p1_dup.status_code == 200
    assert p1_dup.json()["id"] == p1.json()["id"]

    # Supersede and verify source_payment_id preserves root lineage
    c2_res = await client.post(
        f"/businesses/{business_id}/qpd-calculations",
        headers=headers,
        json={"tax_year": 2026, "quarter_label": "Q1v2", "quarter": 1, "exchange_rate": 26.8, "usd_sales": 90000, "zig_sales": 0},
    )
    assert c2_res.status_code == 201
    carried = c2_res.json()["payments"][0]
    assert carried["source_payment_id"] == p1.json()["id"]
    assert carried["is_date_inferred"] is False

    # Filtered list query
    active_only = await client.get(
        f"/businesses/{business_id}/qpd-calculations?status=active&tax_year=2026&limit=10&offset=0",
        headers=headers,
    )
    assert active_only.status_code == 200
    assert [row["id"] for row in active_only.json()] == [c2_res.json()["id"]]

    # Registration fails closed with 503 and deletes unverified user when email fails
    import app.api.routes.auth as auth_routes

    async def failing_send(to_email: str, code: str) -> None:
        raise RuntimeError("SMTP down")

    monkeypatch.setattr(auth_routes, "send_verification_email", failing_send)
    fail_reg = await client.post("/auth/register", json={"email": "rollback@example.com", "password": VALID_PASSWORD})
    assert fail_reg.status_code == 503

    async def ok_send(to_email: str, code: str) -> None:
        SENT_CODES[to_email] = code

    monkeypatch.setattr(auth_routes, "send_verification_email", ok_send)
    retry_reg = await client.post("/auth/register", json={"email": "rollback@example.com", "password": VALID_PASSWORD})
    assert retry_reg.status_code == 201

