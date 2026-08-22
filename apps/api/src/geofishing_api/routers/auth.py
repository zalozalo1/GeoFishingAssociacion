import hmac
import logging
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, HTTPException, status

from geofishing_api import verification
from geofishing_api.dependencies import CurrentUser, ServicesDep
from geofishing_api.emails import send_best_effort, verification_email
from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.schemas import (
    LoginRequest,
    LogoutRequest,
    MessageResponse,
    RefreshRequest,
    RegisterRequest,
    RegistrationResponse,
    ResendVerificationRequest,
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


def user_response(user: dict) -> UserResponse:
    fields = {
        key: user[key] for key in UserResponse.model_fields if key != "email_verified"
    }
    fields["email_verified"] = user.get("email_verified_at") is not None
    return UserResponse.model_validate(fields)


async def issue_verification_code(services: Any, user: dict) -> bool:
    """Store a fresh challenge and mail it. Returns whether SMTP accepted the message."""
    code = verification.generate_code()
    now = isoformat(utc_now())
    await services.verifications.upsert({
        "user_id": user["id"],
        "code_hash": verification.fingerprint(services.settings, user["id"], code),
        "expires_at": verification.expiry(services.settings),
        "sent_at": now,
        "created_at": now,
    })
    return await send_best_effort(
        services.emails,
        verification_email(
            user["email"],
            user["name"],
            code,
            services.settings.email_verification_ttl_minutes,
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
async def register(body: RegisterRequest, services: ServicesDep) -> RegistrationResponse:
    email = str(body.email).strip().lower()
    if await services.users.by_email(email):
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")
    now = isoformat(utc_now())
    try:
        user = await services.users.create({
            "id": str(uuid4()),
            "name": body.name,
            "email": email,
            "password_hash": services.security.hash_password(body.password),
            "status": UserStatus.PENDING.value,
            "role": UserRole.USER.value,
            "created_at": now,
            "updated_at": now,
        })
    except Exception:
        if await services.users.by_email(email):
            raise HTTPException(
                status.HTTP_409_CONFLICT, "An account with this email already exists"
            ) from None
        raise
    sent = await issue_verification_code(services, user)
    return RegistrationResponse(user=user_response(user), verification_email_sent=sent)


@router.post("/verify-email", response_model=VerificationResponse)
async def verify_email(body: VerifyEmailRequest, services: ServicesDep) -> VerificationResponse:
    user = await services.users.by_email(str(body.email).strip().lower())
    if not user:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, INVALID_CODE_DETAIL)
    if user["email_verified_at"] is not None:
        # A retried submission of the winning code must stay successful, otherwise a
        # lost response leaves the app stuck on the code screen.
        return VerificationResponse(user=user_response(user))
    record = await services.verifications.get(user["id"])
    if record is None or verification.is_expired(record):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, INVALID_CODE_DETAIL)
    if int(record["attempts"]) >= services.settings.email_verification_max_attempts:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many incorrect codes were entered. Request a new code.",
        )
    if not verification.matches(
        services.settings, user["id"], body.code, str(record["code_hash"])
    ):
        await services.verifications.record_failed_attempt(user["id"])
        raise HTTPException(status.HTTP_400_BAD_REQUEST, INVALID_CODE_DETAIL)
    await services.verifications.consume(
        user["id"], str(record["code_hash"]), isoformat(utc_now())
    )
    verified = await services.users.get(user["id"])
    if verified is None or verified["email_verified_at"] is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "Your email could not be confirmed right now. Please try again.",
        )
    return VerificationResponse(user=user_response(verified))


@router.post("/resend-verification", response_model=MessageResponse)
async def resend_verification(
    body: ResendVerificationRequest, services: ServicesDep
) -> MessageResponse:
    user = await services.users.by_email(str(body.email).strip().lower())
    if user is not None and user["email_verified_at"] is None:
        record = await services.verifications.get(user["id"])
        # Silently skipping a throttled resend keeps the response identical for every
        # address, so the throttle window cannot be used to probe for accounts.
        if verification.resend_allowed(record, services.settings):
            await issue_verification_code(services, user)
    return MessageResponse(message=RESEND_MESSAGE)


@router.post("/login", response_model=TokenPair)
async def login(body: LoginRequest, services: ServicesDep) -> TokenPair:
    user = await services.users.by_email(str(body.email).lower())
    # Always run a hash verification to reduce account enumeration timing differences.
    hash_value = user["password_hash"] if user else services.security.dummy_password_hash
    valid = services.security.verify_password(hash_value, body.password)
    if not user or not valid:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")
    if user["email_verified_at"] is None:
        # Checked before status so the app can send the user back to the code screen
        # instead of showing a generic "awaiting approval" wall they cannot clear.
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


@router.post("/refresh", response_model=TokenPair)
async def refresh(body: RefreshRequest, services: ServicesDep) -> TokenPair:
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
        family_id = payload.get("family")
        if isinstance(family_id, str) and family_id:
            # Logout invalidates the current successor too, so an older token cannot
            # recover it through the rotation grace path.
            await services.refresh_tokens.revoke_family(family_id, isoformat(utc_now()))
        else:
            await services.refresh_tokens.revoke(payload["jti"], isoformat(utc_now()))
    except TokenError:
        pass
    return MessageResponse(message="Logged out")


@router.get("/me", response_model=UserResponse)
async def me(user: CurrentUser) -> UserResponse:
    return user_response(user)
