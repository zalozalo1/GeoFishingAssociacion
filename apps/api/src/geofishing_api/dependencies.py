from dataclasses import dataclass
from pathlib import Path
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from geofishing_api.chat_repository import ChatRepository
from geofishing_api.config import Settings, get_settings
from geofishing_api.db.base import Database
from geofishing_api.emails import EmailSender, build_email_sender
from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.rate_limit import LocalBurstLimiter
from geofishing_api.repositories import (
    JournalRepository,
    NotificationRepository,
    PasswordResetRepository,
    PendingRegistrationRepository,
    RateLimitRepository,
    RefreshTokenRepository,
    SocialRepository,
    SpotRepository,
    StorageCleanupRepository,
    UserRepository,
)
from geofishing_api.security import SecurityService, TokenError
from geofishing_api.storage.base import PhotoStorage

bearer = HTTPBearer(auto_error=False)


@dataclass(slots=True)
class Services:
    settings: Settings
    db: Database
    photos: PhotoStorage
    security: SecurityService
    emails: EmailSender
    users: UserRepository
    refresh_tokens: RefreshTokenRepository
    password_resets: PasswordResetRepository
    registrations: PendingRegistrationRepository
    journal: JournalRepository
    spots: SpotRepository
    social: SocialRepository
    notifications: NotificationRepository
    cleanup: StorageCleanupRepository
    rate_limits: RateLimitRepository
    map_reads: LocalBurstLimiter
    chats: ChatRepository
    chat_realtime_available: bool


def build_services(
    settings: Settings,
    db: Database,
    photos: PhotoStorage,
    emails: EmailSender | None = None,
    *,
    chat_realtime_available: bool = False,
) -> Services:
    return Services(
        settings=settings,
        db=db,
        photos=photos,
        security=SecurityService(settings),
        emails=emails if emails is not None else build_email_sender(settings),
        users=UserRepository(db),
        refresh_tokens=RefreshTokenRepository(db),
        password_resets=PasswordResetRepository(db),
        registrations=PendingRegistrationRepository(db),
        journal=JournalRepository(db),
        spots=SpotRepository(db),
        social=SocialRepository(db),
        notifications=NotificationRepository(db),
        cleanup=StorageCleanupRepository(db),
        rate_limits=RateLimitRepository(db),
        # One settled map gesture should make one request. This generous ceiling is a
        # circuit breaker for buggy clients, not something normal navigation approaches.
        map_reads=LocalBurstLimiter(30, 15),
        chats=ChatRepository(db),
        chat_realtime_available=chat_realtime_available,
    )


def services_from_request(request: Request) -> Services:
    services = request.scope.get("geofishing.services")
    if services is None:
        services = getattr(request.app.state, "services", None)
    if services is None:
        raise RuntimeError("Application services have not been configured")
    return services


ServicesDep = Annotated[Services, Depends(services_from_request)]


async def current_user(
    services: ServicesDep,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> dict:
    if credentials is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Authentication required")
    try:
        payload = services.security.decode(credentials.credentials, "access")
    except TokenError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, str(exc)) from exc
    user = await services.users.get(payload["sub"])
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "User no longer exists")
    if user["status"] != UserStatus.ACTIVE:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"Account is {user['status']}")
    return user


CurrentUser = Annotated[dict, Depends(current_user)]


async def current_admin(user: CurrentUser) -> dict:
    if user["role"] != UserRole.ADMIN:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Administrator permission required")
    return user


CurrentAdmin = Annotated[dict, Depends(current_admin)]


async def configure_local_services(app) -> None:
    settings = get_settings()
    from geofishing_api.db.sqlite import SQLiteDatabase
    from geofishing_api.storage.local import LocalPhotoStorage

    db = SQLiteDatabase(settings.database_path)
    migrations = Path(__file__).resolve().parents[2] / "migrations"
    await db.initialize(migrations)
    if settings.photo_backend == "r2":
        from geofishing_api.storage.r2_s3 import R2S3PhotoStorage

        photos = R2S3PhotoStorage(
            settings.r2_endpoint_url,
            settings.r2_access_key_id,
            settings.r2_secret_access_key,
            settings.r2_bucket,
        )
    else:
        photos = LocalPhotoStorage(settings.local_photo_path)
    app.state.services = build_services(settings, db, photos)
