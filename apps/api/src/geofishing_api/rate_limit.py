"""How often one caller may reach an endpoint, counted where every runtime can see it.

Nothing in this API bounded request rate. Login is the most expensive thing it serves --
Argon2id at 19 MiB is slow on purpose -- so an unthrottled login endpoint is both a
password-guessing channel and a way to exhaust the CPU budget of the Durable Object that
exists precisely to afford that hash. Registration and code entry are cheaper but reach
outward: one mails an address, the other guesses a six-digit secret.

The counter is a database row rather than process memory because there is no process to
hold it. Workers spreads requests across isolates that share nothing, and the Docker
deployment is a different runtime again; an in-memory limiter would count a fraction of the
traffic in each and bound nothing. A fixed window is used rather than a sliding one because
it costs a single upsert: at the boundary a caller can send up to twice the limit across
two adjacent windows, which is the accepted price and still bounded.

Identities are stored as a keyed fingerprint, never in the clear. The limiter needs to know
that two requests came from the same caller, not who that caller is, and a table of
addresses and IPs would be a liability that serves no purpose here.
"""

import hashlib
import hmac
import logging
import math
import time
from collections import OrderedDict, deque
from collections.abc import Callable
from dataclasses import dataclass

from fastapi import HTTPException, Request, status

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class RateLimit:
    """One named budget: `limit` requests per `window_seconds`, per caller."""

    name: str
    limit: int
    window_seconds: int


# Password guessing, per source address. Deliberately low: a person signing in mistypes a
# password two or three times, never twenty.
LOGIN_PER_ADDRESS = RateLimit("login-ip", 20, 300)
# ...and per account, so a distributed attempt on one member's password is bounded even
# when every request comes from somewhere new.
LOGIN_PER_ACCOUNT = RateLimit("login-email", 10, 900)
# Registration mails a stranger's address, so this is a spend limit as much as a rate limit.
REGISTER_PER_ADDRESS = RateLimit("register-ip", 5, 900)
RESEND_PER_ADDRESS = RateLimit("resend-ip", 5, 900)
# A six-digit code is a million values. `email_verification_max_attempts` bounds guessing
# against one registration; this bounds guessing spread across many of them.
VERIFY_PER_ADDRESS = RateLimit("verify-ip", 20, 900)
# Reset requests send mail and must not let a caller flood one member's inbox. The
# per-account budget also holds when a distributed attack comes from many addresses.
PASSWORD_RESET_REQUEST_PER_ADDRESS = RateLimit("password-reset-request-ip", 5, 900)
PASSWORD_RESET_REQUEST_PER_ACCOUNT = RateLimit("password-reset-request-email", 3, 900)
PASSWORD_RESET_CONFIRM_PER_ADDRESS = RateLimit("password-reset-confirm-ip", 20, 900)
PASSWORD_RESET_CONFIRM_PER_ACCOUNT = RateLimit("password-reset-confirm-email", 10, 900)
# Comment flooding, per member. High enough that a real conversation never notices.
COMMENT_PER_MEMBER = RateLimit("comment-user", 30, 300)
# Chat writes are inexpensive but amplify to every connected member and eventually push.
CHAT_CREATE_PER_MEMBER = RateLimit("chat-create-user", 30, 3600)
CHAT_MESSAGE_PER_MEMBER = RateLimit("chat-message-user", 120, 60)
# Four uploads can belong to one message. Thirty per minute leaves room for retries while
# bounding storage, multipart parsing, and format-validation work before a message exists.
CHAT_ATTACHMENT_PER_MEMBER = RateLimit("chat-attachment-user", 30, 60)
CHAT_EVENT_PER_MEMBER = RateLimit("chat-event-user", 240, 60)
CHAT_REPORT_PER_MEMBER = RateLimit("chat-report-user", 10, 3600)
CHAT_SOCKET_TICKET_PER_MEMBER = RateLimit("chat-ticket-user", 60, 300)

RATE_LIMITED_DETAIL = "Too many requests. Wait a moment and try again."


class LocalBurstLimiter:
    """Bound accidental read floods without turning every read into a database write.

    Authentication and email budgets must be authoritative across Worker isolates, so those
    counters live in D1. The map guard has a different job: stop a broken client or one hot
    connection from continuously hammering an otherwise cheap read. Keeping it process-local
    makes it free of D1 writes; Cloudflare's edge rate limiting remains the deployment-wide
    protection, while this guard also protects the single-process Docker deployment.

    The identity map is LRU-bounded so arbitrary bearer tokens cannot grow process memory.
    """

    def __init__(
        self,
        limit: int,
        window_seconds: int,
        *,
        max_identities: int = 5_000,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if limit < 1 or window_seconds < 1 or max_identities < 1:
            raise ValueError("Burst limiter values must be positive")
        self.limit = limit
        self.window_seconds = window_seconds
        self.max_identities = max_identities
        self.clock = clock
        self._windows: OrderedDict[str, deque[float]] = OrderedDict()

    def enforce(self, identity: str) -> None:
        now = self.clock()
        cutoff = now - self.window_seconds
        window = self._windows.setdefault(identity, deque())
        while window and window[0] <= cutoff:
            window.popleft()
        self._windows.move_to_end(identity)

        if len(window) >= self.limit:
            retry_after = max(1, math.ceil(window[0] + self.window_seconds - now))
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                RATE_LIMITED_DETAIL,
                headers={"Retry-After": str(retry_after)},
            )

        window.append(now)
        while len(self._windows) > self.max_identities:
            self._windows.popitem(last=False)


def client_identifier(request: Request, trust_proxy_headers: bool) -> str:
    """Identify the caller behind a request as well as the deployment allows.

    `CF-Connecting-IP` is written by Cloudflare and overwrites whatever the client sent, so
    on the Worker it is authoritative. `X-Forwarded-For` is not: any client can send one,
    so it is read only where an operator has said a trusted proxy sets it, and only its
    rightmost entry -- the hop that proxy observed, rather than whatever the client
    prepended to it.
    """
    cloudflare = request.headers.get("cf-connecting-ip")
    if cloudflare:
        return cloudflare.strip()
    if trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            hops = [hop.strip() for hop in forwarded.split(",") if hop.strip()]
            if hops:
                return hops[-1]
    client = request.client
    return client.host if client and client.host else "unknown"


def bucket_key(secret: str, limit: RateLimit, identity: str) -> str:
    """Name one caller's budget without recording who they are."""
    digest = hmac.new(
        secret.encode(), f"rate-limit:{limit.name}:{identity}".encode(), hashlib.sha256
    ).hexdigest()
    return f"{limit.name}:{digest[:32]}"


async def enforce(services, limit: RateLimit, identity: str) -> None:
    """Count one request against a budget, refusing it once the budget is spent.

    Fails open. A limiter that cannot read its own counter must not be the reason nobody
    can sign in -- and every endpoint guarded here needs the same database for its real
    work anyway, so a failure at this point is about to surface on its own merits.
    """
    try:
        hits = await services.rate_limits.hit(
            bucket_key(services.settings.jwt_secret, limit, identity), limit.window_seconds
        )
    except Exception:
        logger.exception("Rate-limit counter unavailable for %s", limit.name)
        return
    if hits > limit.limit:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            RATE_LIMITED_DETAIL,
            headers={"Retry-After": str(limit.window_seconds)},
        )


async def enforce_for_request(services, request: Request, limit: RateLimit) -> None:
    """Count one request against a budget held by its source address."""
    await enforce(
        services,
        limit,
        client_identifier(request, services.settings.trust_proxy_headers),
    )
