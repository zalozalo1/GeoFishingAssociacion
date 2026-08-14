import hmac
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter, HTTPException, status

from geofishing_api.dependencies import CurrentUser, ServicesDep
from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.schemas import (
    LoginRequest,
    LogoutRequest,
    MessageResponse,
    RefreshRequest,
    RegisterRequest,
    RegistrationResponse,
    TokenPair,
    UserResponse,
)
from geofishing_api.security import TokenError
from geofishing_api.time import isoformat, utc_now

router = APIRouter(prefix="/auth", tags=["Authentication"])


def user_response(user: dict) -> UserResponse:
    return UserResponse.model_validate({key: user[key] for key in UserResponse.model_fields})


async def store_refresh(services, token: str, claims) -> None:
    now = utc_now()
    await services.refresh_tokens.create({
        "jti": claims.jti,
        "family_id": claims.family_id,
        "user_id": claims.user_id,
        "token_hash": services.security.hash_token(token),
        "expires_at": isoformat(datetime.fromtimestamp(claims.expires_at, UTC)),
        "created_at": isoformat(now),
    })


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
    return RegistrationResponse(user=user_response(user))


@router.post("/login", response_model=TokenPair)
async def login(body: LoginRequest, services: ServicesDep) -> TokenPair:
    user = await services.users.by_email(str(body.email).lower())
    # Always run a hash verification to reduce account enumeration timing differences.
    hash_value = user["password_hash"] if user else services.security.dummy_password_hash
    valid = services.security.verify_password(hash_value, body.password)
    if not user or not valid:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")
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
    record = await services.refresh_tokens.get(payload["jti"])
    if not record or record["revoked_at"] or not hmac.compare_digest(
        record["token_hash"], services.security.hash_token(body.refresh_token)
    ):
        await services.refresh_tokens.revoke_family(payload.get("family", ""), isoformat(utc_now()))
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Refresh token reuse or revocation detected")
    user = await services.users.get(payload["sub"])
    if not user or user["status"] != UserStatus.ACTIVE:
        await services.refresh_tokens.revoke_family(payload["family"], isoformat(utc_now()))
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Account is not active")
    new_refresh, claims = services.security.create_refresh_token(user["id"], payload["family"])
    now = isoformat(utc_now())
    replacement = {
        "jti": claims.jti, "family_id": claims.family_id, "user_id": user["id"],
        "token_hash": services.security.hash_token(new_refresh),
        "expires_at": isoformat(datetime.fromtimestamp(claims.expires_at, UTC)), "created_at": now,
    }
    if not await services.refresh_tokens.rotate(payload["jti"], replacement, now):
        await services.refresh_tokens.revoke_family(payload["family"], now)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Refresh token has already been used")
    access, expires_in = services.security.create_access_token(user["id"], user["role"])
    return TokenPair(
        access_token=access, refresh_token=new_refresh, expires_in=expires_in,
        user=user_response(user),
    )


@router.post("/logout", response_model=MessageResponse)
async def logout(body: LogoutRequest, services: ServicesDep) -> MessageResponse:
    try:
        payload = services.security.decode(body.refresh_token, "refresh")
        await services.refresh_tokens.revoke(payload["jti"], isoformat(utc_now()))
    except TokenError:
        pass
    return MessageResponse(message="Logged out")


@router.get("/me", response_model=UserResponse)
async def me(user: CurrentUser) -> UserResponse:
    return user_response(user)
