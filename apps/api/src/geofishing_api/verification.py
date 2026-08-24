"""Email-ownership codes: generation, fingerprinting, and expiry policy.

A six-digit code has only a million values, so the stored fingerprint is keyed with
the application secret rather than being a bare digest: a leaked database row cannot
be reversed with a table of a million hashes. Argon2 is deliberately not used here --
the guessing budget is bounded by `email_verification_max_attempts`, and the Worker's
password Durable Object is the only place with room for that much CPU.

The fingerprint is bound to the email address rather than a user id, because no
account exists until the address is proved. It is bound to the parked password hash
as well, so a code can only ever create the account it was issued for: registering an
address that someone else has already started replaces the parked credentials, and
without this binding the code already in that person's inbox would still verify -- and
would create their account holding the second registrant's password.
"""

import hashlib
import hmac
import secrets
from datetime import timedelta

from geofishing_api.config import Settings
from geofishing_api.time import isoformat, parse_datetime, utc_now

CODE_DIGITS = 6


def generate_code() -> str:
    return f"{secrets.randbelow(10**CODE_DIGITS):0{CODE_DIGITS}d}"


def fingerprint(settings: Settings, email: str, code: str, password_hash: str) -> str:
    """Fingerprint a code against the exact registration it was issued for.

    Including the password hash is what makes a code non-transferable between attempts.
    Argon2 salts every hash, so re-registering with the same password still produces a
    different binding, and a superseded code stops verifying the moment it is superseded.
    """
    return hmac.new(
        settings.jwt_secret.encode(),
        f"email-verification:{email.lower()}:{password_hash}:{code}".encode(),
        hashlib.sha256,
    ).hexdigest()


def matches(
    settings: Settings, email: str, code: str, password_hash: str, stored_hash: str
) -> bool:
    return hmac.compare_digest(
        fingerprint(settings, email, code, password_hash), stored_hash
    )


def expiry(settings: Settings) -> str:
    return isoformat(
        utc_now() + timedelta(minutes=settings.email_verification_ttl_minutes)
    )


def is_expired(record: dict) -> bool:
    try:
        return parse_datetime(str(record["expires_at"])) <= utc_now()
    except (KeyError, TypeError, ValueError):
        # An unreadable expiry is treated as expired so a corrupt row cannot become
        # a code that never dies.
        return True


def resend_allowed(record: dict | None, settings: Settings) -> bool:
    if record is None:
        return True
    try:
        elapsed = (utc_now() - parse_datetime(str(record["sent_at"]))).total_seconds()
    except (KeyError, TypeError, ValueError):
        return True
    return elapsed >= settings.email_verification_resend_seconds
