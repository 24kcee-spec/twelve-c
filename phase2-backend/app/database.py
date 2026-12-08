from __future__ import annotations

import ssl
from collections.abc import AsyncGenerator
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.config import get_settings

settings = get_settings()


def build_async_engine_args(raw_url: str) -> tuple[str, dict]:
    url = raw_url.strip()
    if url.startswith("sqlite"):
        return url, {}

    if url.startswith("postgres://"):
        url = "postgresql+asyncpg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://"):
        url = "postgresql+asyncpg://" + url[len("postgresql://") :]
    elif url.startswith("postgresql+psycopg2://"):
        url = "postgresql+asyncpg://" + url[len("postgresql+psycopg2://") :]
    elif url.startswith("postgresql+psycopg://"):
        url = "postgresql+asyncpg://" + url[len("postgresql+psycopg://") :]

    parsed = urlparse(url)
    query_pairs = parse_qsl(parsed.query, keep_blank_values=True)
    sslmode = None
    filtered_pairs: list[tuple[str, str]] = []
    for k, v in query_pairs:
        kl = k.lower()
        if kl == "sslmode":
            sslmode = v.lower()
        elif kl == "channel_binding":
            # asyncpg does not accept libpq's channel_binding parameter in URLs
            continue
        else:
            filtered_pairs.append((k, v))

    clean_url = urlunparse(parsed._replace(query=urlencode(filtered_pairs)))
    host = (parsed.hostname or "").lower()
    is_local = host in {"localhost", "127.0.0.1", "db"}

    connect_args: dict = {}
    if sslmode == "disable":
        pass
    elif sslmode in {"require", "verify-ca", "verify-full", "no-verify"} or (not is_local and host):
        ctx = ssl.create_default_context()
        if sslmode == "no-verify":
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
        connect_args["ssl"] = ctx

    return clean_url, connect_args


_engine_url, _engine_connect_args = build_async_engine_args(settings.database_url)
engine = create_async_engine(
    _engine_url,
    connect_args=_engine_connect_args,
    pool_pre_ping=True,
    future=True,
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine, class_=AsyncSession, expire_on_commit=False, autoflush=False
)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()
