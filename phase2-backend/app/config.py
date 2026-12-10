"""
Centralised, typed application settings.

Everything here is read from environment variables (or a local .env file
during development) - nothing is hardcoded, so the same image can be
promoted from dev -> staging -> prod by swapping env vars only.
"""
from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # Postgres
    database_url: str
    database_url_sync: str | None = None

    @property
    def effective_database_url_sync(self) -> str:
        raw = (self.database_url_sync or "").strip()
        if not raw:
            raw = self.database_url.strip()
        if raw.startswith("sqlite+aiosqlite://"):
            return "sqlite://" + raw[len("sqlite+aiosqlite://") :]
        if raw.startswith("postgres://"):
            return "postgresql://" + raw[len("postgres://") :]
        if raw.startswith("postgresql+asyncpg://"):
            return "postgresql://" + raw[len("postgresql+asyncpg://") :]
        if raw.startswith("postgresql+psycopg://"):
            return "postgresql://" + raw[len("postgresql+psycopg://") :]
        return raw

    # JWT
    jwt_secret_key: str
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 7

    # MFA
    mfa_issuer_name: str = "ZIMRA QPD Calculator"
    # Fernet key for encrypting mfa_secret / mfa_secret_pending at rest.
    # Generate with: python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    mfa_encryption_key: str | None = None

    # App
    environment: str = "development"
    cors_origins: str = "http://localhost:3000,https://twelve-c.vercel.app,https://twelvec.vercel.app"
    trust_proxy_headers: bool = False
    trusted_proxies: str = ""
    rate_limit_storage_url: str | None = None

    # Frontend base URL - used to build the link inside verification emails,
    # e.g. https://twelvec.vercel.app or http://localhost:3000
    frontend_url: str = "http://localhost:3000"

    # Email verification code lifetime (numeric OTP, not a link)
    email_verification_code_expire_minutes: int = 15

    # Brevo (transactional email) - https://app.brevo.com - free tier, works
    # with any "from" address once that address is verified as a sender
    # (no domain purchase required, unlike Resend).
    brevo_api_key: str | None = None
    brevo_sender_email: str = "onboarding@example.com"
    brevo_sender_name: str = "Twelve C"

    # Google Sign-In (OAuth) - https://console.cloud.google.com/apis/credentials
    google_client_id: str | None = None

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def trusted_proxy_list(self) -> list[str]:
        return [ip.strip() for ip in self.trusted_proxies.split(",") if ip.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()