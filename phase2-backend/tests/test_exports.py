from __future__ import annotations

import pytest

pytestmark = pytest.mark.asyncio

VALID_PASSWORD = "Str0ngPassw0rd!"

from tests.conftest import SENT_CODES


async def _auth_headers(client, email):
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    code = SENT_CODES[email]
    await client.post("/auth/verify-email", json={"email": email, "code": code})
    r = await client.post("/auth/login", json={"email": email, "password": VALID_PASSWORD})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _calc_payload(quarter: int, usd_sales: float) -> dict:
    return {
        "tax_year": 2026,
        "quarter_label": f"Q{quarter}",
        "quarter": quarter,
        "exchange_rate": 26.8,
        "usd_sales": usd_sales,
        "zig_sales": usd_sales * 26.8,
        "usd_expenses": {"cost_of_sales": 20_000, "salaries": 10_000, "other_expenses": 5_000, "capital_allowances": 0},
        "zig_expenses": {},
    }


async def test_excel_export_with_no_calculations_still_downloads(client):
    headers = await _auth_headers(client, "export-blank@example.com")
    r = await client.post("/businesses", headers=headers, json={"name": "Blank Export Co"})
    business_id = r.json()["id"]

    r = await client.get(
        f"/businesses/{business_id}/export/excel", headers=headers, params={"tax_year": 2026}
    )
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert "Blank-Export-Co" in r.headers["content-disposition"]
    assert r.content.startswith(b"PK")  # xlsx is a zip container


async def test_pdf_export_with_no_calculations_still_downloads(client):
    headers = await _auth_headers(client, "export-blank-pdf@example.com")
    r = await client.post("/businesses", headers=headers, json={"name": "Blank Export Co"})
    business_id = r.json()["id"]

    r = await client.get(
        f"/businesses/{business_id}/export/pdf", headers=headers, params={"tax_year": 2026}
    )
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "application/pdf"
    assert r.content.startswith(b"%PDF")


async def test_excel_export_after_a_real_calculation(client):
    headers = await _auth_headers(client, "export-real@example.com")
    r = await client.post("/businesses", headers=headers, json={"name": "Real Export Co"})
    business_id = r.json()["id"]

    r = await client.post(
        f"/businesses/{business_id}/qpd-calculations", headers=headers, json=_calc_payload(1, 100_000)
    )
    assert r.status_code == 201, r.text

    r = await client.get(
        f"/businesses/{business_id}/export/excel", headers=headers, params={"tax_year": 2026}
    )
    assert r.status_code == 200, r.text
    assert r.content.startswith(b"PK")

    r = await client.get(
        f"/businesses/{business_id}/export/pdf", headers=headers, params={"tax_year": 2026}
    )
    assert r.status_code == 200, r.text
    assert r.content.startswith(b"%PDF")


async def test_export_ownership_isolation(client):
    headers_a = await _auth_headers(client, "export-owner-a@example.com")
    headers_b = await _auth_headers(client, "export-owner-b@example.com")
    r = await client.post("/businesses", headers=headers_a, json={"name": "Owner A Export Co"})
    business_id = r.json()["id"]

    r = await client.get(
        f"/businesses/{business_id}/export/excel", headers=headers_b, params={"tax_year": 2026}
    )
    assert r.status_code == 404

    r = await client.get(
        f"/businesses/{business_id}/export/pdf", headers=headers_b, params={"tax_year": 2026}
    )
    assert r.status_code == 404


async def test_export_requires_auth(client):
    r = await client.get(
        "/businesses/00000000-0000-0000-0000-000000000000/export/excel",
        params={"tax_year": 2026},
    )
    assert r.status_code == 401


async def test_export_rejects_out_of_range_tax_year(client):
    headers = await _auth_headers(client, "export-bounds@example.com")
    r = await client.post("/businesses", headers=headers, json={"name": "Bounds Export Co"})
    business_id = r.json()["id"]

    for bad_year in (1999, 2101):
        r_xlsx = await client.get(
            f"/businesses/{business_id}/export/excel", headers=headers, params={"tax_year": bad_year}
        )
        assert r_xlsx.status_code == 422, r_xlsx.text
        r_pdf = await client.get(
            f"/businesses/{business_id}/export/pdf", headers=headers, params={"tax_year": bad_year}
        )
        assert r_pdf.status_code == 422, r_pdf.text


async def test_export_uses_query_meta_and_neutralizes_formulas(client):
    from io import BytesIO
    from openpyxl import load_workbook

    headers = await _auth_headers(client, "export-meta-query@example.com")
    r = await client.post("/businesses", headers=headers, json={"name": "Meta Query Co"})
    business_id = r.json()["id"]

    meta_params = {
        "tax_year": 2026,
        "firm_name": "=Moyo & Ncube CA",
        "tin_number": "2001234567",
        "client_ref": "BYO-042",
        "prepared_by": "+T. Dube",
        "reviewed_by": "R. Sibanda",
    }
    r_xlsx = await client.get(
        f"/businesses/{business_id}/export/excel", headers=headers, params=meta_params
    )
    assert r_xlsx.status_code == 200, r_xlsx.text
    wb = load_workbook(BytesIO(r_xlsx.content))
    ws = wb["Read Me"]
    values = [str(cell.value) for row in ws.iter_rows() for cell in row if cell.value is not None]
    joined = "\n".join(values)
    assert "'=Moyo & Ncube CA" in joined
    assert "'+T. Dube" in joined
    assert "2001234567" in joined
    assert "BYO-042" in joined
    assert "R. Sibanda" in joined

    r_pdf = await client.get(
        f"/businesses/{business_id}/export/pdf",
        headers=headers,
        params={**meta_params, "firm_name": "Moyo & Ncube CA", "prepared_by": "T. Dube"},
    )
    assert r_pdf.status_code == 200, r_pdf.text
    assert r_pdf.content.startswith(b"%PDF")
    assert b"Generated " in r_pdf.content or len(r_pdf.content) > 1500


async def test_export_falls_back_to_saved_business_working_paper_meta(client):
    from io import BytesIO
    from openpyxl import load_workbook

    headers = await _auth_headers(client, "export-meta-db@example.com")
    r = await client.post(
        "/businesses",
        headers=headers,
        json={
            "name": "DB Saved Meta Co",
            "wp_firm_name": "Matabeleland Tax Advisors",
            "wp_tin_number": "2000778899",
            "wp_client_ref": "MT-09",
            "wp_prepared_by": "K. Ncube",
            "wp_reviewed_by": "M. Moyo",
        },
    )
    assert r.status_code == 201, r.text
    business_id = r.json()["id"]
    assert r.json()["wp_firm_name"] == "Matabeleland Tax Advisors"

    r_xlsx = await client.get(
        f"/businesses/{business_id}/export/excel", headers=headers, params={"tax_year": 2026}
    )
    assert r_xlsx.status_code == 200, r_xlsx.text
    wb = load_workbook(BytesIO(r_xlsx.content))
    ws = wb["Read Me"]
    joined = "\n".join(str(c.value) for row in ws.iter_rows() for c in row if c.value is not None)
    assert "Matabeleland Tax Advisors" in joined
    assert "2000778899" in joined
    assert "MT-09" in joined
    assert "K. Ncube" in joined
    assert "M. Moyo" in joined

    r_pdf = await client.get(
        f"/businesses/{business_id}/export/pdf",
        headers=headers,
        params={
            "tax_year": 2026,
            "firm_name": "Very Long Chartered Accountants & Business Advisory Partnership Bulawayo " * 2,
        },
    )
    assert r_pdf.status_code == 200, r_pdf.text
    assert r_pdf.content.startswith(b"%PDF")

