from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_prefix="APP_", extra="ignore", case_sensitive=False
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
    max_photo_bytes: int = Field(default=10 * 1024 * 1024, ge=1024, le=25 * 1024 * 1024)
    r2_endpoint_url: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket: str | None = None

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
