from __future__ import annotations

import logging

import httpx

from app.config import get_settings

settings = get_settings()
logger = logging.getLogger(__name__)

BREVO_API_URL = "https://api.brevo.com/v3/smtp/email"


async def _send_brevo_email(to_email: str, subject: str, html: str, log_context: str) -> bool:
    if not settings.brevo_api_key:
        logger.warning("BREVO_API_KEY not set - skipping %s email dispatch", log_context)
        return True

    payload = {
        "sender": {"name": settings.brevo_sender_name, "email": settings.brevo_sender_email},
        "to": [{"email": to_email}],
        "subject": subject,
        "htmlContent": html,
    }
    headers = {
        "api-key": settings.brevo_api_key,
        "Content-Type": "application/json",
        "Accept": "application/json",
    }

    for attempt in range(2):
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                response = await client.post(BREVO_API_URL, json=payload, headers=headers)
                if 200 <= response.status_code < 300:
                    return True
                logger.error(
                    "Brevo returned HTTP %s when sending %s email (attempt %s)",
                    response.status_code,
                    log_context,
                    attempt + 1,
                )
                if response.status_code < 500:
                    return False
        except httpx.HTTPError as exc:
            logger.error(
                "HTTP error sending %s email (attempt %s): %s",
                log_context,
                attempt + 1,
                exc.__class__.__name__,
            )
    return False


async def send_verification_email(to_email: str, code: str) -> bool:
    """Send a 6-digit "verify your email" code via Brevo."""
    html = f"""
    <div style="font-family: 'IBM Plex Sans', Arial, sans-serif; max-width: 480px; margin: 0 auto;">
      <h2 style="color:#1a1a1a;">Verify your email</h2>
      <p style="color:#333; line-height:1.5;">
        Thanks for signing up for Twelve C. Enter this code to verify your email
        address and activate your account:
      </p>
      <p style="margin: 28px 0; text-align:center;">
        <span style="display:inline-block; background:#f4f1ea; color:#0b6b53; font-family:monospace;
                     font-size:32px; font-weight:700; letter-spacing:8px; padding:16px 24px; border-radius:8px;">
          {code}
        </span>
      </p>
      <p style="color:#666; font-size:13px;">
        This code expires in {settings.email_verification_code_expire_minutes} minutes.
        If you didn't create a Twelve C account, you can ignore this email.
      </p>
    </div>
    """
    return await _send_brevo_email(to_email, f"{code} is your Twelve C verification code", html, "verification")


async def send_password_reset_email(to_email: str, code: str) -> bool:
    """Send a 6-digit "reset your password" code via Brevo."""
    html = f"""
    <div style="font-family: 'IBM Plex Sans', Arial, sans-serif; max-width: 480px; margin: 0 auto;">
      <h2 style="color:#1a1a1a;">Reset your password</h2>
      <p style="color:#333; line-height:1.5;">
        We received a request to reset the password for your Twelve C account.
        Enter this code to choose a new password:
      </p>
      <p style="margin: 28px 0; text-align:center;">
        <span style="display:inline-block; background:#f4f1ea; color:#0b6b53; font-family:monospace;
                     font-size:32px; font-weight:700; letter-spacing:8px; padding:16px 24px; border-radius:8px;">
          {code}
        </span>
      </p>
      <p style="color:#666; font-size:13px;">
        This code expires in {settings.email_verification_code_expire_minutes} minutes.
        If you didn't request a password reset, you can safely ignore this email -
        your password will not be changed.
      </p>
    </div>
    """
    return await _send_brevo_email(to_email, f"{code} is your Twelve C password reset code", html, "password reset")