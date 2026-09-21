"""Generation and verification policy for password-reset email codes."""

import hashlib
import hmac
import secrets
from datetime import timedelta

from geofishing_api.config import Settings
from geofishing_api.time import isoformat, parse_datetime, utc_now

CODE_DIGITS = 6


def generate_code() -> str:
    return f"{secrets.randbelow(10**CODE_DIGITS):0{CODE_DIGITS}d}"


def fingerprint(
    settings: Settings, email: str, code: str, current_password_hash: str
) -> str:
    """Bind a code to the address and exact password state that received it."""
    return hmac.new(
        settings.jwt_secret.encode(),
        f"password-reset:{email.lower()}:{current_password_hash}:{code}".encode(),
        hashlib.sha256,
    ).hexdigest()


def matches(
    settings: Settings,
    email: str,
    code: str,
    current_password_hash: str,
    stored_hash: str,
) -> bool:
    return hmac.compare_digest(
        fingerprint(settings, email, code, current_password_hash), stored_hash
    )


def expiry(settings: Settings) -> str:
    return isoformat(utc_now() + timedelta(minutes=settings.password_reset_ttl_minutes))


def is_expired(record: dict) -> bool:
    try:
        return parse_datetime(str(record["expires_at"])) <= utc_now()
    except (KeyError, TypeError, ValueError):
        return True


def resend_allowed(record: dict | None, settings: Settings) -> bool:
    if record is None:
        return True
    try:
        elapsed = (utc_now() - parse_datetime(str(record["sent_at"]))).total_seconds()
    except (KeyError, TypeError, ValueError):
        return True
    return elapsed >= settings.password_reset_resend_seconds
