from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _repository_env_file() -> Path | str:
    """Locate the single repository-root .env, whatever directory the API is run from.

    Local development keeps one configuration file at the repository root, so a
    working-directory-relative lookup would find it only when uvicorn happens to be
    launched there. The `apps` check keeps an unrelated `.env` in some parent of an
    installed package from being picked up; Docker and the Worker pass real
    environment variables and never reach a file at all.
    """
    for directory in Path(__file__).resolve().parents:
        if (directory / "apps").is_dir() and (directory / ".env").is_file():
            return directory / ".env"
    return ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_repository_env_file(),
        env_prefix="APP_",
        extra="ignore",
        case_sensitive=False,
    )

    env: Literal["development", "test", "production"] = "development"
    database_path: Path = Path("data/geofishing.db")
    photo_backend: Literal["local", "r2"] = "local"
    local_photo_path: Path = Path("data/photos")
    jwt_secret: str = "development-only-secret-change-me-32-chars"
    jwt_issuer: str = "geofishing-api"
    jwt_audience: str = "geofishing-clients"
    access_token_minutes: int = Field(default=15, ge=5, le=60)
    refresh_token_days: int = Field(default=30, ge=1, le=90)
    refresh_rotation_grace_seconds: int = Field(default=10, ge=1, le=30)
    allowed_origins: list[str] = ["http://localhost:3000"]
    # Whether `X-Forwarded-For` may be believed when identifying a caller for rate limits.
    # Any client can send that header, so it counts only where an operator has confirmed a
    # trusted proxy sets it. Cloudflare's own `CF-Connecting-IP` is authoritative and needs
    # no such switch, so the Worker never depends on this.
    trust_proxy_headers: bool = False
    max_photo_bytes: int = Field(default=10 * 1024 * 1024, ge=1024, le=25 * 1024 * 1024)
    # A clip is uploaded and served in one piece, so this ceiling is also the peak memory a
    # single media request costs the Worker. The client caps recording length to keep an
    # ordinary trip clip well inside it; raising it here without measuring that is unsafe.
    max_video_bytes: int = Field(default=25 * 1024 * 1024, ge=1024, le=50 * 1024 * 1024)
    # Chat uploads are staged one object per request. Keep the hard byte ceilings explicit
    # per kind so operations can tighten a risky format without changing every other one.
    max_chat_image_bytes: int = Field(default=10 * 1024 * 1024, ge=1024, le=25 * 1024 * 1024)
    # Migration 0018 has the same 25 MiB hard ceiling. Keep configuration at or below it so
    # an upload cannot reach R2 successfully and then fail its canonical D1 metadata insert.
    max_chat_video_bytes: int = Field(default=25 * 1024 * 1024, ge=1024, le=25 * 1024 * 1024)
    max_chat_voice_bytes: int = Field(default=10 * 1024 * 1024, ge=1024, le=25 * 1024 * 1024)
    max_chat_file_bytes: int = Field(default=10 * 1024 * 1024, ge=1024, le=25 * 1024 * 1024)
    max_chat_attachment_total_bytes: int = Field(
        default=40 * 1024 * 1024, ge=1024, le=100 * 1024 * 1024
    )
    # A profile picture and a cover image are downscaled on the device before upload and are
    # fetched on every screen that names their owner, so they get a much tighter ceiling than
    # trip media: the cost here is paid on reads, not once on a write.
    max_profile_image_bytes: int = Field(default=2 * 1024 * 1024, ge=1024, le=10 * 1024 * 1024)
    r2_endpoint_url: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket: str | None = None

    # Transactional email. Cloudflare Workers refuse outbound port 25, so the
    # submission ports are the only usable ones on the deployed runtime.
    smtp_host: str | None = None
    smtp_port: int = Field(default=587, ge=1, le=65535)
    smtp_security: Literal["starttls", "ssl", "none"] = "starttls"
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_timeout_seconds: int = Field(default=15, ge=1, le=120)
    email_from_address: str | None = None
    email_from_name: str = "GeoFishing Associacion"
    email_verification_ttl_minutes: int = Field(default=15, ge=1, le=120)
    email_verification_max_attempts: int = Field(default=5, ge=1, le=20)
    email_verification_resend_seconds: int = Field(default=60, ge=0, le=3600)
    password_reset_ttl_minutes: int = Field(default=15, ge=1, le=120)
    password_reset_max_attempts: int = Field(default=5, ge=1, le=20)
    password_reset_resend_seconds: int = Field(default=60, ge=0, le=3600)

    # Optional credential for projects that enable Expo's enhanced push security.
    expo_access_token: SecretStr | None = None
    expo_push_url: str = "https://exp.host/--/api/v2/push/send"
    expo_receipts_url: str = "https://exp.host/--/api/v2/push/getReceipts"

    @property
    def max_media_bytes(self) -> int:
        """The upload ceiling the body guard enforces before the media type is known."""
        return max(self.max_photo_bytes, self.max_video_bytes)

    @property
    def max_chat_attachment_bytes(self) -> int:
        """The pre-parser ceiling for one chat attachment of an as-yet unknown kind."""
        return max(
            self.max_chat_image_bytes,
            self.max_chat_video_bytes,
            self.max_chat_voice_bytes,
            self.max_chat_file_bytes,
        )

    @property
    def smtp_configured(self) -> bool:
        return bool(self.smtp_host and self.email_from_address)

    @model_validator(mode="after")
    def validate_email_settings(self) -> "Settings":
        if self.smtp_host and not self.email_from_address:
            raise ValueError("APP_EMAIL_FROM_ADDRESS is required when APP_SMTP_HOST is set")
        if self.smtp_configured and self.smtp_security == "none" and self.smtp_username:
            raise ValueError(
                "APP_SMTP_SECURITY=none would send SMTP credentials in the clear; "
                "use starttls or ssl"
            )
        return self

    @model_validator(mode="after")
    def validate_production_secrets(self) -> "Settings":
        if self.env == "production" and len(self.jwt_secret) < 32:
            raise ValueError("APP_JWT_SECRET must contain at least 32 characters in production")
        if self.env == "production" and self.jwt_secret.startswith("development-only"):
            raise ValueError("APP_JWT_SECRET must be changed in production")
        if self.photo_backend == "r2" and not all(
            (
                self.r2_endpoint_url,
                self.r2_access_key_id,
                self.r2_secret_access_key,
                self.r2_bucket,
            )
        ):
            raise ValueError("All APP_R2_* values are required for the R2 S3 adapter")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
