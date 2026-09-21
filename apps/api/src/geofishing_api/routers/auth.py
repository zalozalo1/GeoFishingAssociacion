import hmac
import logging
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, status

from geofishing_api import password_reset, verification
from geofishing_api.dependencies import CurrentUser, ServicesDep
from geofishing_api.emails import (
    password_reset_email,
    pending_registration_email,
    send_best_effort,
    verification_email,
)
from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.maintenance import sweep_if_due
from geofishing_api.rate_limit import (
    LOGIN_PER_ACCOUNT,
    LOGIN_PER_ADDRESS,
    PASSWORD_RESET_CONFIRM_PER_ACCOUNT,
    PASSWORD_RESET_CONFIRM_PER_ADDRESS,
    PASSWORD_RESET_REQUEST_PER_ACCOUNT,
    PASSWORD_RESET_REQUEST_PER_ADDRESS,
    REGISTER_PER_ADDRESS,
    RESEND_PER_ADDRESS,
    VERIFY_PER_ADDRESS,
    enforce,
    enforce_for_request,
)
from geofishing_api.schemas import (
    LoginRequest,
    LogoutRequest,
    MessageResponse,
    RefreshRequest,
    RegisterRequest,
    RegistrationResponse,
    RequestPasswordResetRequest,
    ResendVerificationRequest,
    ResetPasswordRequest,
    TokenPair,
    UserResponse,
    VerificationResponse,
    VerifyEmailRequest,
)
from geofishing_api.security import TokenError
from geofishing_api.time import isoformat, parse_datetime, utc_now

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["Authentication"])

# Deliberately identical for a wrong code, an expired code, an account with no live
# challenge, and an address that was never registered: the endpoint is unauthenticated,
# so distinguishing them would turn it into an account-existence oracle.
INVALID_CODE_DETAIL = "That verification code is invalid or has expired. Request a new one."

# Resend never confirms whether an address is registered either.
RESEND_MESSAGE = (
    "If that address has an account awaiting confirmation, a new code is on its way."
)
PASSWORD_RESET_MESSAGE = (
    "If an account exists for that address, a password reset code is on its way."
)
INVALID_RESET_DETAIL = "That password reset code is invalid or has expired. Request a new one."
TERMS_VERSION = "2026-09-18"


def user_response(user: dict) -> UserResponse:
    fields = {
        key: user[key] for key in UserResponse.model_fields if key != "email_verified"
    }
    fields["email_verified"] = user.get("email_verified_at") is not None
    return UserResponse.model_validate(fields)


async def issue_verification_code(
    services: Any,
    email: str,
    name: str,
    password_hash: str,
    terms_accepted_at: str | None,
    terms_version: str | None,
) -> bool:
    """Park the registration with a fresh challenge and mail the code.

    Returns whether SMTP accepted the message.
    """
    code = verification.generate_code()
    now = isoformat(utc_now())
    await services.registrations.upsert({
        "email": email,
        "name": name,
        "password_hash": password_hash,
        "code_hash": verification.fingerprint(
            services.settings, email, code, password_hash
        ),
        "expires_at": verification.expiry(services.settings),
        "sent_at": now,
        "terms_accepted_at": terms_accepted_at,
        "terms_version": terms_version,
        "created_at": now,
    })
    return await send_best_effort(
        services.emails,
        verification_email(
            email, name, code, services.settings.email_verification_ttl_minutes
        ),
    )


async def issue_password_reset_code(services: Any, user: dict) -> bool:
    email = str(user["email"]).lower()
    code = password_reset.generate_code()
    now = isoformat(utc_now())
    await services.password_resets.upsert({
        "email": email,
        "user_id": user["id"],
        "code_hash": password_reset.fingerprint(
            services.settings, email, code, str(user["password_hash"])
        ),
        "expires_at": password_reset.expiry(services.settings),
        "sent_at": now,
        "created_at": now,
    })
    return await send_best_effort(
        services.emails,
        password_reset_email(
            email, str(user["name"]), code, services.settings.password_reset_ttl_minutes
        ),
    )


async def store_refresh(services, token: str, claims) -> None:
    await services.refresh_tokens.create({
        "jti": claims.jti,
        "family_id": claims.family_id,
        "user_id": claims.user_id,
        "token_hash": services.security.hash_token(token),
        "issued_at": claims.issued_at,
        "expires_at": isoformat(datetime.fromtimestamp(claims.expires_at, UTC)),
        "created_at": isoformat(datetime.fromtimestamp(claims.issued_at, UTC)),
    })


def refresh_record_matches(record: dict | None, payload: dict, token_hash: str) -> bool:
    return bool(
        record
        and hmac.compare_digest(str(record["token_hash"]), token_hash)
        and record["user_id"] == payload["sub"]
        and record["family_id"] == payload["family"]
    )


async def immediate_grace_successor(
    services: Any,
    payload: dict,
    presented_hash: str,
    now: datetime,
) -> str | None:
    """Return the exact direct successor only during the bounded rotation grace period."""
    replacement = await services.refresh_tokens.immediate_replacement(payload["jti"])
    if not replacement:
        return None
    if not (
        hmac.compare_digest(str(replacement["parent_token_hash"]), presented_hash)
        and replacement["parent_user_id"] == payload["sub"]
        and replacement["parent_family_id"] == payload["family"]
        and replacement["user_id"] == payload["sub"]
        and replacement["family_id"] == payload["family"]
        and replacement["revoked_at"] is None
        and replacement["replaced_by"] is None
    ):
        return None
    try:
        rotated_at = parse_datetime(str(replacement["parent_revoked_at"]))
    except (TypeError, ValueError):
        return None
    elapsed = (now - rotated_at).total_seconds()
    if not 0 <= elapsed <= services.settings.refresh_rotation_grace_seconds:
        return None
    try:
        token = services.security.reconstruct_refresh_token(replacement)
        successor_payload = services.security.decode(token, "refresh")
    except TokenError:
        return None
    if not (
        successor_payload.get("sub") == payload["sub"]
        and successor_payload.get("family") == payload["family"]
        and successor_payload.get("jti") == replacement["jti"]
    ):
        return None
    return token


async def active_refresh_user(services: Any, payload: dict, now: datetime) -> dict:
    user = await services.users.get(payload["sub"])
    if not user or user["status"] != UserStatus.ACTIVE:
        await services.refresh_tokens.revoke_family(payload["family"], isoformat(now))
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Account is not active")
    return user


async def reject_refresh_reuse(services: Any, family_id: str, now: datetime) -> None:
    await services.refresh_tokens.revoke_family(family_id, isoformat(now))
    raise HTTPException(
        status.HTTP_401_UNAUTHORIZED,
        "Refresh token reuse or revocation detected",
    )


def token_pair(services: Any, user: dict, refresh_token: str) -> TokenPair:
    access, expires_in = services.security.create_access_token(user["id"], user["role"])
    return TokenPair(
        access_token=access,
        refresh_token=refresh_token,
        expires_in=expires_in,
        user=user_response(user),
    )


@router.post("/register", response_model=RegistrationResponse, status_code=status.HTTP_201_CREATED)
async def register(
    body: RegisterRequest, request: Request, services: ServicesDep
) -> RegistrationResponse:
    # Registration mails a stranger's address, so this bounds spend as much as rate.
    await enforce_for_request(services, request, REGISTER_PER_ADDRESS)
    # Registration is what fills `pending_registrations`, so it is also what pays to keep
    # it small. The sweep runs at most once per interval per runtime instance and never
    # raises, so it cannot change what this endpoint answers.
    await sweep_if_due(services)
    email = str(body.email).strip().lower()
    if await services.users.by_email(email):
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")
    # No account is created here. An abandoned attempt must never occupy the address,
    # so the details wait in `pending_registrations` and a later attempt replaces the
    # first with a fresh code.
    #
    # "Later" is doing real work. Re-registering used to mail a code every single time, so
    # this endpoint would send an unlimited number of emails to any address anyone typed --
    # `resend-verification` was throttled and this, the other way to reach exactly the same
    # code, was not. The same clock now governs both: inside the window the parked attempt
    # is left exactly as it is, which also means the code already sitting in that person's
    # inbox keeps working instead of being invalidated by a request they did not make.
    existing = await services.registrations.get(email)
    if (
        existing is not None
        # Only a code that can still be entered is worth protecting. Once it has expired
        # there is nothing to invalidate and nothing in that inbox that works, so a repeat
        # registration is the person starting over and gets a new code.
        and not verification.is_expired(existing)
        and not verification.resend_allowed(existing, services.settings)
    ):
        # Truthful: a verification email for this address went out moments ago. It also
        # gives away nothing, because reaching this line requires knowing the address is
        # mid-registration, which the 409 above already reveals for a real account.
        return RegistrationResponse(email=email, verification_email_sent=True)
    sent = await issue_verification_code(
        services,
        email,
        body.name,
        services.security.hash_password(body.password),
        isoformat(utc_now()),
        TERMS_VERSION,
    )
    return RegistrationResponse(email=email, verification_email_sent=sent)


@router.post("/verify-email", response_model=VerificationResponse)
async def verify_email(
    body: VerifyEmailRequest, request: Request, services: ServicesDep
) -> VerificationResponse:
    # `email_verification_max_attempts` bounds guessing against one registration. This
    # bounds it across many, which is the shape a real attack on a six-digit code takes.
    await enforce_for_request(services, request, VERIFY_PER_ADDRESS)
    email = str(body.email).strip().lower()
    record = await services.registrations.get(email)
    if record is None:
        # The challenge is gone either because it was already consumed or because it
        # never existed. Only an account proves the former.
        if await services.users.by_email(email):
            return VerificationResponse(email=email)
        raise HTTPException(status.HTTP_400_BAD_REQUEST, INVALID_CODE_DETAIL)
    if verification.is_expired(record):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, INVALID_CODE_DETAIL)
    if int(record["attempts"]) >= services.settings.email_verification_max_attempts:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many incorrect codes were entered. Request a new code.",
        )
    # The stored password hash is part of the fingerprint, so a code issued against a
    # registration that has since been replaced no longer matches -- and can therefore no
    # longer create this account holding somebody else's password.
    if not verification.matches(
        services.settings,
        email,
        body.code,
        str(record["password_hash"]),
        str(record["code_hash"]),
    ):
        await services.registrations.record_failed_attempt(email)
        raise HTTPException(status.HTTP_400_BAD_REQUEST, INVALID_CODE_DETAIL)

    now = isoformat(utc_now())
    created = False
    try:
        await services.users.create({
            "id": str(uuid4()),
            "name": record["name"],
            "email": email,
            "password_hash": record["password_hash"],
            "status": UserStatus.PENDING.value,
            "role": UserRole.USER.value,
            # Accounts only ever reach `users` through this path, so the column is
            # never NULL for a row created here.
            "email_verified_at": now,
            "terms_accepted_at": record.get("terms_accepted_at"),
            "terms_version": record.get("terms_version"),
            "created_at": now,
            "updated_at": now,
        })
        created = True
    except Exception:
        # Two submissions of the same winning code race here; the unique email index
        # lets exactly one create the account and the loser reports the same success.
        if not await services.users.by_email(email):
            raise
    await services.registrations.delete(email)
    if created:
        # A verified account is now in the admin queue. Do not mail admins for
        # unverified attempts or repeat submissions of the same winning code.
        for admin_email in await services.users.active_admin_emails():
            await send_best_effort(
                services.emails,
                pending_registration_email(admin_email, str(record["name"]), email),
            )
    return VerificationResponse(email=email)


@router.post("/resend-verification", response_model=MessageResponse)
async def resend_verification(
    body: ResendVerificationRequest, request: Request, services: ServicesDep
) -> MessageResponse:
    await enforce_for_request(services, request, RESEND_PER_ADDRESS)
    email = str(body.email).strip().lower()
    record = await services.registrations.get(email)
    # Silently skipping a throttled or absent registration keeps the response identical
    # for every address, so this cannot be used to probe for accounts.
    if record is not None and verification.resend_allowed(record, services.settings):
        await issue_verification_code(
            services,
            email,
            str(record["name"]),
            str(record["password_hash"]),
            record.get("terms_accepted_at"),
            record.get("terms_version"),
        )
    return MessageResponse(message=RESEND_MESSAGE)


@router.post("/login", response_model=TokenPair)
async def login(body: LoginRequest, request: Request, services: ServicesDep) -> TokenPair:
    # Before any branch, so the housekeeping cost is identical on every path through this
    # endpoint and cannot become a signal about whether an address is known.
    await sweep_if_due(services)
    email = str(body.email).strip().lower()
    # Two budgets, because one attacker is not one shape. The address budget stops a single
    # source working through a password list; the account budget stops a distributed attempt
    # on one member, where every request arrives from somewhere new. Both are counted before
    # the password is verified, so a refused request never reaches Argon2 -- which is the
    # point: the hash is deliberately expensive, and that expense is the thing being
    # protected as much as the password behind it.
    await enforce_for_request(services, request, LOGIN_PER_ADDRESS)
    await enforce(services, LOGIN_PER_ACCOUNT, email)
    user = await services.users.by_email(email)
    # Someone who registered but never entered their code has no account yet, so the
    # honest answer would be "invalid email or password". Recognising their password
    # against the parked registration instead lets the app reopen the code screen.
    pending = None if user else await services.registrations.get(email)
    # Exactly one hash verification on every path, whichever record supplied the hash,
    # so an unknown address costs the same as a known one.
    if user:
        hash_value = user["password_hash"]
    elif pending:
        hash_value = str(pending["password_hash"])
    else:
        hash_value = services.security.dummy_password_hash
    valid = services.security.verify_password(hash_value, body.password)
    if pending and valid:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Your email address is not confirmed yet. Enter the code we emailed you.",
        )
    if not user or not valid:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")
    if user["email_verified_at"] is None:
        # Unreachable by construction: verify-email is the only path that inserts into
        # `users`, and migration 0009 moved every older unverified row out. Kept as a
        # fail-closed backstop rather than trusting that to stay true.
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Your email address is not confirmed yet. Enter the code we emailed you.",
        )
    if user["status"] != UserStatus.ACTIVE:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"Account is {user['status']}")
    access, expires_in = services.security.create_access_token(user["id"], user["role"])
    refresh, claims = services.security.create_refresh_token(user["id"])
    await store_refresh(services, refresh, claims)
    return TokenPair(
        access_token=access,
        refresh_token=refresh,
        expires_in=expires_in,
        user=user_response(user),
    )


@router.post("/request-password-reset", response_model=MessageResponse)
async def request_password_reset(
    body: RequestPasswordResetRequest, request: Request, services: ServicesDep
) -> MessageResponse:
    email = str(body.email).strip().lower()
    await enforce_for_request(services, request, PASSWORD_RESET_REQUEST_PER_ADDRESS)
    await enforce(services, PASSWORD_RESET_REQUEST_PER_ACCOUNT, email)
    user = await services.users.by_email(email)
    existing = await services.password_resets.get(email) if user else None
    # Every response is identical. Inside the resend window the original challenge stays
    # valid, which avoids invalidating a code because somebody else repeated the request.
    if user is not None and password_reset.resend_allowed(existing, services.settings):
        await issue_password_reset_code(services, user)
    return MessageResponse(message=PASSWORD_RESET_MESSAGE)


@router.post("/reset-password", response_model=MessageResponse)
async def reset_password(
    body: ResetPasswordRequest, request: Request, services: ServicesDep
) -> MessageResponse:
    email = str(body.email).strip().lower()
    await enforce_for_request(services, request, PASSWORD_RESET_CONFIRM_PER_ADDRESS)
    await enforce(services, PASSWORD_RESET_CONFIRM_PER_ACCOUNT, email)
    user = await services.users.by_email(email)
    record = await services.password_resets.get(email)
    if user is None or record is None or password_reset.is_expired(record):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, INVALID_RESET_DETAIL)
    if int(record["attempts"]) >= services.settings.password_reset_max_attempts:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many incorrect codes were entered. Request a new code.",
        )
    code_hash = str(record["code_hash"])
    current_password_hash = str(user["password_hash"])
    if not password_reset.matches(
        services.settings, email, body.code, current_password_hash, code_hash
    ):
        await services.password_resets.record_failed_attempt(email, code_hash)
        raise HTTPException(status.HTTP_400_BAD_REQUEST, INVALID_RESET_DETAIL)
    if services.security.verify_password(current_password_hash, body.new_password):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "Your new password must be different from the old one."
        )

    changed = await services.password_resets.complete(
        email=email,
        user_id=str(user["id"]),
        code_hash=code_hash,
        current_password_hash=current_password_hash,
        new_password_hash=services.security.hash_password(body.new_password),
        now=isoformat(utc_now()),
    )
    if not changed:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, INVALID_RESET_DETAIL)
    return MessageResponse(
        message="Your password has been updated. Sign in with your new password."
    )


@router.post("/refresh", response_model=TokenPair)
async def refresh(body: RefreshRequest, services: ServicesDep) -> TokenPair:
    # Rotation is what grows `refresh_tokens`, and it is the request an active member makes
    # most predictably, which makes it the steadiest place to hang the sweep. It runs first
    # because this endpoint returns from several branches.
    await sweep_if_due(services)
    try:
        payload = services.security.decode(body.refresh_token, "refresh")
    except TokenError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, str(exc)) from exc
    if not all(
        isinstance(payload.get(claim), str) and payload[claim]
        for claim in ("sub", "jti", "family")
    ):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid refresh-token claims")
    now = utc_now()
    presented_hash = services.security.hash_token(body.refresh_token)
    record = await services.refresh_tokens.get(payload["jti"])
    if not refresh_record_matches(record, payload, presented_hash):
        await reject_refresh_reuse(services, payload["family"], now)
    if record["revoked_at"]:
        grace_token = await immediate_grace_successor(
            services, payload, presented_hash, now
        )
        if grace_token:
            user = await active_refresh_user(services, payload, now)
            return token_pair(services, user, grace_token)
        await reject_refresh_reuse(services, payload["family"], now)

    user = await active_refresh_user(services, payload, now)
    new_refresh, claims = services.security.create_refresh_token(user["id"], payload["family"])
    rotated_at = isoformat(now)
    replacement = {
        "jti": claims.jti, "family_id": claims.family_id, "user_id": user["id"],
        "token_hash": services.security.hash_token(new_refresh),
        "issued_at": claims.issued_at,
        "expires_at": isoformat(datetime.fromtimestamp(claims.expires_at, UTC)),
        "created_at": isoformat(datetime.fromtimestamp(claims.issued_at, UTC)),
    }
    if await services.refresh_tokens.rotate(payload["jti"], replacement, rotated_at):
        return token_pair(services, user, new_refresh)

    # Another isolate won the compare-and-swap. Return that exact successor so
    # every overlapping response writes the same refresh cookie.
    grace_token = await immediate_grace_successor(
        services, payload, presented_hash, utc_now()
    )
    if grace_token:
        return token_pair(services, user, grace_token)
    await reject_refresh_reuse(services, payload["family"], utc_now())


@router.post("/logout", response_model=MessageResponse)
async def logout(body: LogoutRequest, services: ServicesDep) -> MessageResponse:
    try:
        payload = services.security.decode(body.refresh_token, "refresh")
        user_id = payload["sub"]
        family_id = payload.get("family")
        # An old token revokes its current successor too. Installation cleanup shares the
        # transaction and never disables the member's other phones or browser sessions.
        await services.refresh_tokens.revoke_logout(
            jti=payload["jti"],
            family_id=family_id if isinstance(family_id, str) and family_id else None,
            user_id=user_id,
            device_id=body.device_id,
            now=isoformat(utc_now()),
        )
    except TokenError:
        pass
    return MessageResponse(message="Logged out")


@router.get("/me", response_model=UserResponse)
async def me(user: CurrentUser) -> UserResponse:
    return user_response(user)
