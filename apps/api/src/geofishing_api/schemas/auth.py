from datetime import datetime
from uuid import UUID

from pydantic import EmailStr, Field, field_validator

from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.schemas.common import APIModel


class RegisterRequest(APIModel):
    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Name must not be blank")
        return normalized


class LoginRequest(APIModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class RefreshRequest(APIModel):
    refresh_token: str


class LogoutRequest(APIModel):
    refresh_token: str


class UserResponse(APIModel):
    id: UUID
    name: str
    email: EmailStr
    status: UserStatus
    role: UserRole
    created_at: datetime
    updated_at: datetime


class RegistrationResponse(APIModel):
    user: UserResponse
    message: str = "Registration received and awaiting administrator approval."


class TokenPair(APIModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserResponse
