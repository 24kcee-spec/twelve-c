from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pyotp
import pytest
from sqlalchemy import select

from app.models.user import User
from tests.conftest import SENT_CODES, SENT_RESET_CODES

pytestmark = pytest.mark.asyncio

VALID_PASSWORD = "Str0ngPassw0rd!"


async def _register_and_login(client, email="user@example.com", password=VALID_PASSWORD):
    r = await client.post("/auth/register", json={"email": email, "password": password})
    assert r.status_code == 201, r.text
    await _verify(client, email)
    r = await client.post("/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()


async def _verify(client, email: str):
    # In production this code is emailed via Brevo; tests capture it from
    # the monkeypatched sender instead, since no real inbox exists here.
    code = SENT_CODES[email]
    r = await client.post("/auth/verify-email", json={"email": email, "code": code})
    assert r.status_code == 200, r.text


async def test_register_rejects_weak_password(client):
    r = await client.post("/auth/register", json={"email": "weak@example.com", "password": "short"})
    assert r.status_code == 422


async def test_register_and_login_returns_access_token(client):
    tokens = await _register_and_login(client)
    assert "access_token" in tokens
    # The refresh token now lives in an httpOnly cookie, not the JSON body -
    # that's intentional, so JS can never read it directly.
    assert "refresh_token" not in tokens
    assert "refresh_token" in client.cookies


async def test_unverified_user_cannot_login(client):
    r = await client.post("/auth/register", json={"email": "unverified@example.com", "password": VALID_PASSWORD})
    assert r.status_code == 201
    r = await client.post("/auth/login", json={"email": "unverified@example.com", "password": VALID_PASSWORD})
    assert r.status_code == 403


async def test_login_wrong_password_rejected(client):
    r = await client.post("/auth/register", json={"email": "a@example.com", "password": VALID_PASSWORD})
    await _verify(client, "a@example.com")
    r = await client.post("/auth/login", json={"email": "a@example.com", "password": "WrongPassword1"})
    assert r.status_code == 401


async def test_me_requires_valid_token(client):
    r = await client.get("/auth/me")
    assert r.status_code == 401

    tokens = await _register_and_login(client, email="b@example.com")
    r = await client.get("/auth/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert r.status_code == 200
    assert r.json()["email"] == "b@example.com"


async def test_mfa_enrollment_and_login_flow(client):
    tokens = await _register_and_login(client, email="mfa@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    setup = await client.post("/auth/mfa/setup", headers=headers)
    assert setup.status_code == 200
    provisioning_uri = setup.json()["provisioning_uri"]
    secret = dict(part.split("=") for part in provisioning_uri.split("?", 1)[1].split("&"))["secret"]

    totp = pyotp.TOTP(secret)
    verify = await client.post("/auth/mfa/verify", headers=headers, json={"totp_code": totp.now()})
    assert verify.status_code == 200
    assert verify.json()["mfa_enabled"] is True

    # Password-only login should now demand an MFA challenge, not tokens.
    login = await client.post("/auth/login", json={"email": "mfa@example.com", "password": VALID_PASSWORD})
    assert login.status_code == 200
    body = login.json()
    assert body["mfa_required"] is True
    pending_token = body["mfa_pending_token"]

    mfa_login = await client.post(
        "/auth/mfa/login", json={"mfa_pending_token": pending_token, "totp_code": totp.now()}
    )
    assert mfa_login.status_code == 200
    assert "access_token" in mfa_login.json()


async def test_mfa_login_rejects_bad_code(client):
    tokens = await _register_and_login(client, email="mfa2@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}
    setup = await client.post("/auth/mfa/setup", headers=headers)
    provisioning_uri = setup.json()["provisioning_uri"]
    secret = dict(part.split("=") for part in provisioning_uri.split("?", 1)[1].split("&"))["secret"]
    totp = pyotp.TOTP(secret)
    await client.post("/auth/mfa/verify", headers=headers, json={"totp_code": totp.now()})

    login = await client.post("/auth/login", json={"email": "mfa2@example.com", "password": VALID_PASSWORD})
    pending_token = login.json()["mfa_pending_token"]

    bad = await client.post(
        "/auth/mfa/login", json={"mfa_pending_token": pending_token, "totp_code": "000000"}
    )
    assert bad.status_code == 401


async def test_refresh_token_rotation(client):
    await _register_and_login(client, email="rot@example.com")

    # httpx carries the httpOnly cookie automatically - no body needed.
    old_cookie = client.cookies.get("refresh_token")
    assert old_cookie is not None

    r = await client.post("/auth/refresh")
    assert r.status_code == 200
    new_cookie = client.cookies.get("refresh_token")
    assert new_cookie != old_cookie

    # Old refresh token must now be dead (rotation) - force the old cookie
    # back in explicitly, since the client has already moved on to the new one.
    reuse = await client.post("/auth/refresh", cookies={"refresh_token": old_cookie})
    assert reuse.status_code == 401


async def test_logout_revokes_refresh_token(client):
    await _register_and_login(client, email="logout@example.com")

    r = await client.post("/auth/logout")
    assert r.status_code == 204

    r = await client.post("/auth/refresh")
    assert r.status_code == 401


async def test_verify_email_wrong_code_rejected(client):
    email = "wrongcode@example.com"
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    real_code = SENT_CODES[email]
    wrong_code = "000000" if real_code != "000000" else "111111"

    r = await client.post("/auth/verify-email", json={"email": email, "code": wrong_code})
    assert r.status_code == 400

    # The real code still works afterwards - one bad guess doesn't burn it.
    r = await client.post("/auth/verify-email", json={"email": email, "code": real_code})
    assert r.status_code == 200


async def test_verify_email_locks_out_after_too_many_wrong_attempts(client):
    email = "bruteforce@example.com"
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    real_code = SENT_CODES[email]
    wrong_code = "000000" if real_code != "000000" else "111111"

    for _ in range(5):
        r = await client.post("/auth/verify-email", json={"email": email, "code": wrong_code})
        assert r.status_code == 400

    # 6th attempt (even with the correct code) is locked out.
    r = await client.post("/auth/verify-email", json={"email": email, "code": real_code})
    assert r.status_code == 429


async def test_resend_verification_issues_a_new_working_code(client):
    email = "resend@example.com"
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    first_code = SENT_CODES[email]

    r = await client.post("/auth/resend-verification", json={"email": email})
    assert r.status_code == 200
    second_code = SENT_CODES[email]
    if first_code == second_code:
        pytest.skip("random 6-digit codes collided - practically a 1-in-a-million fluke")

    # The old code must no longer work (a fresh code invalidates it)...
    r = await client.post("/auth/verify-email", json={"email": email, "code": first_code})
    assert r.status_code == 400

    # ...but the new one verifies successfully.
    r = await client.post("/auth/verify-email", json={"email": email, "code": second_code})
    assert r.status_code == 200


async def test_resend_verification_does_not_leak_account_existence(client):
    r = await client.post("/auth/resend-verification", json={"email": "nobody@example.com"})
    assert r.status_code == 200
    assert "exists" in r.json()["message"] or "on its way" in r.json()["message"]


# ---------------------------------------------------------------------------
# Password reset
# ---------------------------------------------------------------------------


async def test_forgot_password_issues_a_reset_code(client):
    email = "forgot@example.com"
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    await _verify(client, email)

    r = await client.post("/auth/forgot-password", json={"email": email})
    assert r.status_code == 200
    assert email in SENT_RESET_CODES


async def test_forgot_password_does_not_leak_account_existence(client):
    # Registered, real account and a made-up email both get the same
    # response - the account's existence is never revealed either way.
    email = "forgot2@example.com"
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    await _verify(client, email)

    real = await client.post("/auth/forgot-password", json={"email": email})
    fake = await client.post("/auth/forgot-password", json={"email": "nobody@example.com"})

    assert real.status_code == 200
    assert fake.status_code == 200
    assert real.json()["message"] == fake.json()["message"]


async def test_forgot_password_skips_google_only_accounts(client, db_session):
    # A Google-only account has no password to reset (hashed_password is
    # None) - forgot-password must still return the generic message, but
    # must not actually issue a code for it.
    email = "googleonly@example.com"
    db_session.add(User(email=email, hashed_password=None, google_id="g-123", is_verified=True))
    await db_session.commit()

    r = await client.post("/auth/forgot-password", json={"email": email})
    assert r.status_code == 200
    assert email not in SENT_RESET_CODES


async def test_reset_password_with_valid_code_succeeds_and_revokes_sessions(client):
    email = "reset@example.com"
    await _register_and_login(client, email=email)
    old_refresh_cookie = client.cookies.get("refresh_token")
    assert old_refresh_cookie is not None

    await client.post("/auth/forgot-password", json={"email": email})
    code = SENT_RESET_CODES[email]

    new_password = "N3wStrongerPassw0rd!"
    r = await client.post(
        "/auth/reset-password", json={"email": email, "code": code, "new_password": new_password}
    )
    assert r.status_code == 200

    # Old password no longer works...
    old = await client.post("/auth/login", json={"email": email, "password": VALID_PASSWORD})
    assert old.status_code == 401

    # ...new password does.
    new = await client.post("/auth/login", json={"email": email, "password": new_password})
    assert new.status_code == 200

    # A password reset is a compromise/recovery signal - the refresh token
    # from the session that existed BEFORE the reset must be dead, not
    # just superseded. Force it back in explicitly since login just issued
    # a fresh one that's now sitting in the cookie jar instead.
    reuse = await client.post("/auth/refresh", cookies={"refresh_token": old_refresh_cookie})
    assert reuse.status_code == 401


async def test_reset_password_wrong_code_rejected_but_real_code_still_works(client):
    email = "resetwrong@example.com"
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    await _verify(client, email)
    await client.post("/auth/forgot-password", json={"email": email})
    real_code = SENT_RESET_CODES[email]
    wrong_code = "000000" if real_code != "000000" else "111111"

    r = await client.post(
        "/auth/reset-password", json={"email": email, "code": wrong_code, "new_password": "N3wPassw0rd!"}
    )
    assert r.status_code == 400

    # One bad guess doesn't burn the real code.
    r = await client.post(
        "/auth/reset-password", json={"email": email, "code": real_code, "new_password": "N3wPassw0rd!"}
    )
    assert r.status_code == 200


async def test_reset_password_locks_out_after_too_many_wrong_attempts(client):
    email = "resetbruteforce@example.com"
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    await _verify(client, email)
    await client.post("/auth/forgot-password", json={"email": email})
    real_code = SENT_RESET_CODES[email]
    wrong_code = "000000" if real_code != "000000" else "111111"

    for _ in range(5):
        r = await client.post(
            "/auth/reset-password", json={"email": email, "code": wrong_code, "new_password": "N3wPassw0rd!"}
        )
        assert r.status_code == 400

    # 6th attempt (even with the correct code) is locked out.
    r = await client.post(
        "/auth/reset-password", json={"email": email, "code": real_code, "new_password": "N3wPassw0rd!"}
    )
    assert r.status_code == 429


async def test_reset_password_expired_code_rejected(client, db_session):
    email = "resetexpired@example.com"
    await client.post("/auth/register", json={"email": email, "password": VALID_PASSWORD})
    await _verify(client, email)
    await client.post("/auth/forgot-password", json={"email": email})
    code = SENT_RESET_CODES[email]

    # Force the code to already be expired.
    result = await db_session.execute(select(User).where(User.email == email))
    user = result.scalars().one()
    user.reset_code_expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    await db_session.commit()

    r = await client.post(
        "/auth/reset-password", json={"email": email, "code": code, "new_password": "N3wPassw0rd!"}
    )
    assert r.status_code == 400


# ---------------------------------------------------------------------------
# Anonymous research study sessions
# ---------------------------------------------------------------------------


async def test_study_session_creates_anonymous_api_identity_and_business(client):
    started = await client.post("/auth/study-session")
    assert started.status_code == 200, started.text
    assert "access_token" in started.json()
    assert "study_refresh_token" in client.cookies
    assert "refresh_token" not in client.cookies

    headers = {"Authorization": f"Bearer {started.json()['access_token']}"}
    me = await client.get("/auth/me", headers=headers)
    assert me.status_code == 200, me.text
    assert me.json()["is_study_guest"] is True
    assert me.json()["email"].endswith("@example.com")

    created = await client.post(
        "/businesses",
        headers=headers,
        json={
            "name": "Khami Timber Enterprises (Pvt) Ltd",
            "default_exchange_rate": 26.8,
            "default_tax_rate": 0.25,
            "default_aids_levy_rate": 0.03,
        },
    )
    assert created.status_code == 201, created.text

    listed = await client.get("/businesses", headers=headers)
    assert listed.status_code == 200, listed.text
    assert [business["id"] for business in listed.json()] == [created.json()["id"]]

    business_id = created.json()["id"]
    calculation = await client.post(
        f"/businesses/{business_id}/qpd-calculations",
        headers=headers,
        json={
            "tax_year": 2026,
            "quarter_label": "Q1",
            "quarter": 1,
            "exchange_rate": 26.8,
            "usd_sales": 100000,
            "zig_sales": 500000,
            "usd_expenses": {
                "cost_of_sales": 30000,
                "salaries": 10000,
                "other_expenses": 5000,
                "capital_allowances": 2000,
            },
            "zig_expenses": {
                "cost_of_sales": 100000,
                "salaries": 50000,
                "other_expenses": 20000,
                "capital_allowances": 0,
            },
        },
    )
    assert calculation.status_code == 201, calculation.text
    assert calculation.json()["result_json"]["total_tax_usd"] > 0

    calculation_id = calculation.json()["id"]
    payment = await client.post(
        f"/businesses/{business_id}/qpd-calculations/{calculation_id}/confirm-payment",
        headers=headers,
        json={"actual_usd_paid": 1000, "actual_zig_paid": 2500},
    )
    assert payment.status_code == 200, payment.text
    assert payment.json()["actual_usd_paid"] == 1000

    assets = await client.post(
        f"/businesses/{business_id}/assets",
        headers=headers,
        json={
            "description": "Study delivery vehicle",
            "category": "motor_vehicle",
            "cost_usd": 15000,
            "cost_zig": 0,
            "year_acquired": 2026,
            "elect_sia": False,
        },
    )
    assert assets.status_code == 201, assets.text

    excel = await client.get(
        f"/businesses/{business_id}/export/excel?tax_year=2026",
        headers=headers,
    )
    assert excel.status_code == 200, excel.text
    assert "spreadsheetml" in excel.headers.get("content-type", "")

    pdf = await client.get(
        f"/businesses/{business_id}/export/pdf?tax_year=2026",
        headers=headers,
    )
    assert pdf.status_code == 200, pdf.text
    assert pdf.headers.get("content-type", "").startswith("application/pdf")


async def test_study_session_resumes_same_guest_and_rotates_refresh_cookie(client):
    first = await client.post("/auth/study-session")
    assert first.status_code == 200, first.text
    first_cookie = client.cookies.get("study_refresh_token")
    first_me = await client.get(
        "/auth/me",
        headers={"Authorization": f"Bearer {first.json()['access_token']}"},
    )
    assert first_me.status_code == 200, first_me.text
    first_id = first_me.json()["id"]

    resumed = await client.post("/auth/study-session")
    assert resumed.status_code == 200, resumed.text
    second_cookie = client.cookies.get("study_refresh_token")
    second_me = await client.get(
        "/auth/me",
        headers={"Authorization": f"Bearer {resumed.json()['access_token']}"},
    )

    assert second_cookie != first_cookie
    assert second_me.status_code == 200, second_me.text
    assert second_me.json()["id"] == first_id


async def test_study_refresh_and_logout_revoke_guest_refresh_cookie(client):
    started = await client.post("/auth/study-session")
    assert started.status_code == 200, started.text
    original_cookie = client.cookies.get("study_refresh_token")

    refreshed = await client.post("/auth/study-refresh")
    assert refreshed.status_code == 200, refreshed.text
    assert client.cookies.get("study_refresh_token") != original_cookie

    ended = await client.post("/auth/study-logout")
    assert ended.status_code == 204, ended.text

    rejected = await client.post("/auth/study-refresh")
    assert rejected.status_code == 401


async def test_study_guest_cannot_use_account_security_or_delete_account(client):
    started = await client.post("/auth/study-session")
    assert started.status_code == 200, started.text
    headers = {"Authorization": f"Bearer {started.json()['access_token']}"}

    mfa = await client.post("/auth/mfa/setup", headers=headers)
    assert mfa.status_code == 403

    deleted = await client.request("DELETE", "/auth/me", headers=headers, json={})
    assert deleted.status_code == 403


async def test_normal_login_clears_only_the_study_refresh_cookie(client):
    await client.post("/auth/study-session")
    assert "study_refresh_token" in client.cookies

    await _register_and_login(client, email="normal-after-study@example.com")

    assert "refresh_token" in client.cookies
    assert not client.cookies.get("study_refresh_token")


async def test_mfa_login_rejects_replayed_pending_token_and_reused_totp_step(client):
    tokens = await _register_and_login(client, email="mfa-replay@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}
    setup = await client.post("/auth/mfa/setup", headers=headers)
    provisioning_uri = setup.json()["provisioning_uri"]
    secret = dict(part.split("=") for part in provisioning_uri.split("?", 1)[1].split("&"))["secret"]
    totp = pyotp.TOTP(secret)

    verify = await client.post("/auth/mfa/verify", headers=headers, json={"totp_code": totp.now()})
    assert verify.status_code == 200

    login1 = await client.post("/auth/login", json={"email": "mfa-replay@example.com", "password": VALID_PASSWORD})
    pending_token = login1.json()["mfa_pending_token"]
    code = totp.now()

    first_use = await client.post("/auth/mfa/login", json={"mfa_pending_token": pending_token, "totp_code": code})
    assert first_use.status_code == 200

    # Reusing the same mfa_pending_token must be rejected.
    replayed_pending = await client.post("/auth/mfa/login", json={"mfa_pending_token": pending_token, "totp_code": code})
    assert replayed_pending.status_code == 401

    # A second login within the same 30s TOTP window with the already-used code must also fail.
    login2 = await client.post("/auth/login", json={"email": "mfa-replay@example.com", "password": VALID_PASSWORD})
    replayed_totp = await client.post(
        "/auth/mfa/login",
        json={"mfa_pending_token": login2.json()["mfa_pending_token"], "totp_code": code},
    )
    assert replayed_totp.status_code == 401


async def test_refresh_and_study_refresh_reject_mismatched_origin(client):
    await _register_and_login(client, email="csrf@example.com")
    bad_refresh = await client.post("/auth/refresh", headers={"Origin": "https://evil.example.com"})
    assert bad_refresh.status_code == 403

    await client.post("/auth/study-session")
    bad_study_refresh = await client.post("/auth/study-refresh", headers={"Origin": "https://evil.example.com"})
    assert bad_study_refresh.status_code == 403


async def test_email_dispatch_never_logs_plaintext_otp(caplog):
    from app.core.email import send_verification_email

    with caplog.at_level("INFO"):
        ok = await send_verification_email("redact@example.com", "654321")
    assert ok is True
    assert "654321" not in caplog.text

