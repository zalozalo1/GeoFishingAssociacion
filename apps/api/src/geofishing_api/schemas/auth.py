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


class VerifyEmailRequest(APIModel):
    email: EmailStr
    code: str = Field(min_length=4, max_length=12)

    @field_validator("code")
    @classmethod
    def normalize_code(cls, value: str) -> str:
        # Accept the spacing and separators people paste out of a mail client.
        digits = "".join(character for character in value if character.isdigit())
        if not digits:
            raise ValueError("Verification code must contain digits")
        return digits


class ResendVerificationRequest(APIModel):
    email: EmailStr


class UserResponse(APIModel):
    id: UUID
    name: str
    email: EmailStr
    status: UserStatus
    role: UserRole
    email_verified: bool
    created_at: datetime
    updated_at: datetime


class RegistrationResponse(APIModel):
    user: UserResponse
    email_verification_required: bool = True
    verification_email_sent: bool = False
    message: str = (
        "Enter the code we sent to your email address to confirm it. "
        "An administrator then reviews your registration."
    )


class VerificationResponse(APIModel):
    user: UserResponse
    message: str = (
        "Email confirmed. Your registration is awaiting administrator approval, "
        "and you will get an email as soon as it is approved."
    )


class TokenPair(APIModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserResponse
