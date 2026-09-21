from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import EmailStr, Field, field_validator

from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.schemas.common import APIModel


class RegisterRequest(APIModel):
    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    # Literal rather than a plain bool makes omission and `false` both a validation error.
    terms_accepted: Literal[True]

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
    device_id: str | None = Field(default=None, min_length=1, max_length=200)


class DeleteAccountRequest(APIModel):
    """A deliberate, re-authenticated request to permanently remove an account."""

    current_password: str = Field(min_length=1, max_length=128)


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


class RequestPasswordResetRequest(APIModel):
    email: EmailStr


class ResetPasswordRequest(APIModel):
    email: EmailStr
    code: str = Field(min_length=4, max_length=12)
    new_password: str = Field(min_length=10, max_length=128)

    @field_validator("code")
    @classmethod
    def normalize_code(cls, value: str) -> str:
        digits = "".join(character for character in value if character.isdigit())
        if not digits:
            raise ValueError("Reset code must contain digits")
        return digits


MAX_BIO_LENGTH = 280


class UserResponse(APIModel):
    id: UUID
    name: str
    email: EmailStr
    status: UserStatus
    role: UserRole
    email_verified: bool
    bio: str = ""
    # `*_media_id` names the stored object; `*_updated_at` is the version the client caches
    # it under, because replacing a picture reuses neither the id nor the bytes' URL.
    avatar_media_id: UUID | None = None
    avatar_updated_at: datetime | None = None
    cover_media_id: UUID | None = None
    cover_updated_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class MemberProfileResponse(APIModel):
    """The safe-to-share portion of a member's profile.

    A member profile is visible to other signed-in, active members, unlike
    ``UserResponse`` which also contains account and authorization information.
    """

    id: UUID
    name: str
    bio: str = ""
    avatar_media_id: UUID | None = None
    avatar_updated_at: datetime | None = None
    cover_media_id: UUID | None = None
    cover_updated_at: datetime | None = None


class UpdateProfileRequest(APIModel):
    """A member editing their own display name and bio.

    Both are optional so the settings screen can save one field without resending the
    other, and an omitted field is left exactly as it was.
    """

    name: str | None = Field(default=None, min_length=1, max_length=100)
    bio: str | None = Field(default=None, max_length=MAX_BIO_LENGTH)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Name must not be blank")
        return normalized

    @field_validator("bio")
    @classmethod
    def normalize_bio(cls, value: str) -> str:
        # A bio is free-form prose, so interior blank lines are the member's own
        # formatting; only the surrounding whitespace is theirs by accident.
        return value.strip()


class RegistrationResponse(APIModel):
    """No account exists yet, so there is no user to describe.

    Registration only parks the submitted details until the address is proved; the
    account is created by `verify-email`.
    """

    email: EmailStr
    email_verification_required: bool = True
    verification_email_sent: bool = False
    message: str = (
        "Enter the code we sent to your email address to confirm it. "
        "An administrator then reviews your registration."
    )


class VerificationResponse(APIModel):
    """Deliberately carries no user record.

    A retried submission of a consumed code cannot be told apart from a guess once the
    challenge is gone, so this response is returned for both. Echoing the account's id,
    name, and role here would hand them to anyone who knows the address.
    """

    email: EmailStr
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
