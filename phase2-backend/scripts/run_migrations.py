"""Concurrency-safe Alembic migration runner for production & staging containers.

Acquires a PostgreSQL session advisory lock before invoking `alembic upgrade head`
so rolling multi-instance container restarts never race on schema DDL, and
validates required encryption secrets prior to running migrations.
"""
from __future__ import annotations

import logging
import subprocess
import sys
from pathlib import Path

from cryptography.fernet import Fernet
from sqlalchemy import create_engine, text

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "engine"))

from app.config import get_settings  # noqa: E402

logger = logging.getLogger("twelvec.migrations")
MIGRATION_LOCK_ID = 742026012


def _validate_environment(sync_url: str, mfa_key: str | None, environment: str) -> None:
    is_non_dev = environment.strip().lower() not in {"development", "dev", "test", "testing"}
    if not (mfa_key or "").strip():
        raise RuntimeError(
            "MFA_ENCRYPTION_KEY must be set before running database migrations."
        )
    try:
        Fernet(mfa_key.strip().encode("utf-8"))
    except Exception as exc:
        raise RuntimeError("MFA_ENCRYPTION_KEY is not a valid Fernet key.") from exc

    if is_non_dev and sync_url.startswith("sqlite"):
        raise RuntimeError("Refusing to run non-development migrations against SQLite.")


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    settings = get_settings()
    sync_url = settings.effective_database_url_sync
    _validate_environment(sync_url, settings.mfa_encryption_key, settings.environment)

    if sync_url.startswith("postgresql"):
        engine = create_engine(sync_url, pool_pre_ping=True)
        with engine.connect() as conn:
            logger.info("Acquiring PostgreSQL migration advisory lock (%s)...", MIGRATION_LOCK_ID)
            conn.execute(text("SELECT pg_advisory_lock(:lock_id)"), {"lock_id": MIGRATION_LOCK_ID})
            try:
                subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=ROOT, check=True)
            finally:
                conn.execute(text("SELECT pg_advisory_unlock(:lock_id)"), {"lock_id": MIGRATION_LOCK_ID})
                logger.info("Released PostgreSQL migration advisory lock.")
    else:
        subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=ROOT, check=True)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
