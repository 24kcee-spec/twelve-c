from slowapi import Limiter
from starlette.requests import Request

from app.config import get_settings


def get_real_client_ip(request: Request) -> str:
    peer_host = request.client.host if request.client and request.client.host else "127.0.0.1"
    settings = get_settings()
    trusted = set(settings.trusted_proxy_list)
    trust_xff = settings.trust_proxy_headers or peer_host in trusted

    if trust_xff:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            hops = [part.strip() for part in forwarded.split(",") if part.strip()]
            for hop in reversed(hops):
                if hop not in trusted:
                    return hop
            if hops:
                return hops[-1]
    return peer_host


_settings = get_settings()
limiter = Limiter(
    key_func=get_real_client_ip,
    storage_uri=(_settings.rate_limit_storage_url or "memory://"),
)