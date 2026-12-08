from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from enum import StrEnum

from jose import JWTError, jwt
from passlib.context import CryptContext

from app.config import get_settings

settings = get_settings()

# Argon2id: the current OWASP-recommended default for password hashing.
pwd_context = CryptContext(schemes=["argon2"], deprecated="auto")


def hash_password(plain_password: str) -> str:
    return pwd_context.hash(plain_password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)


class TokenType(StrEnum):
    ACCESS = "access"
    REFRESH = "refresh"
    MFA_PENDING = "mfa_pending"  # short-lived token issued after password check, before TOTP


def _create_token(subject: str, token_type: TokenType, expires_delta: timedelta) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": subject,
        "type": token_type.value,
        "iat": now,
        "exp": now + expires_delta,
        "jti": str(uuid.uuid4()),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def create_access_token(user_id: uuid.UUID) -> str:
    return _create_token(
        str(user_id), TokenType.ACCESS, timedelta(minutes=settings.access_token_expire_minutes)
    )


def create_refresh_token(user_id: uuid.UUID) -> str:
    return _create_token(
        str(user_id), TokenType.REFRESH, timedelta(days=settings.refresh_token_expire_days)
    )


def create_mfa_pending_token(user_id: uuid.UUID) -> str:
    # Deliberately very short-lived: only bridges "password verified" -> "TOTP submitted".
    return _create_token(str(user_id), TokenType.MFA_PENDING, timedelta(minutes=5))


def generate_verification_code() -> str:
    """A zero-padded 6-digit numeric OTP, e.g. '042917'."""
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_verification_code(code: str) -> str:
    """Keyed HMAC-SHA256 digest so a leaked DB cannot brute-force 6-digit OTPs offline."""
    return hmac.new(
        settings.jwt_secret_key.encode("utf-8"),
        b"twelvec-otp:" + code.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def verify_verification_code(code: str, stored_hash: str) -> bool:
    expected = hash_verification_code(code)
    if hmac.compare_digest(expected, stored_hash):
        return True
    # Backward-compatible check for legacy unkeyed hashes that have not yet expired.
    legacy = hashlib.sha256(code.encode("utf-8")).hexdigest()
    return hmac.compare_digest(legacy, stored_hash)


def decode_token(token: str) -> dict:
    """Raises jose.JWTError (or subclasses) if invalid/expired - caller handles it."""
    return jwt.decode(token, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])


def hash_refresh_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


__all__ = [
    "JWTError",
    "TokenType",
    "hash_password",
    "verify_password",
    "create_access_token",
    "create_refresh_token",
    "create_mfa_pending_token",
    "generate_verification_code",
    "hash_verification_code",
    "verify_verification_code",
    "decode_token",
    "hash_refresh_token",
]