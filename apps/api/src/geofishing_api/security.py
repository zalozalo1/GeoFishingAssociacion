import hashlib
from dataclasses import dataclass
from datetime import timedelta
from uuid import uuid4

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from geofishing_api.config import Settings
from geofishing_api.time import utc_now

_PASSWORD_HASHER = PasswordHasher(
    time_cost=2, memory_cost=19 * 1024, parallelism=1, hash_len=32, salt_len=16
)
# Valid, precomputed Argon2id hash of a fixed sentinel. It exists only to equalize the
# nonexistent-user login path and must not be generated while constructing request services.
_DUMMY_PASSWORD_HASH = (
    "$argon2id$v=19$m=19456,t=2,p=1$jZqYRNg1zvYGaQ9CQEEHzA$"
    "qUqv3QNCujzwYoYSI7K4hxvBdX+33AvoahJoBxhbCjE"
)


class TokenError(ValueError):
    pass


@dataclass(slots=True)
class RefreshTokenClaims:
    user_id: str
    jti: str
    family_id: str
    expires_at: int


class SecurityService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        # OWASP's Argon2id minimum profile: 19 MiB, 2 iterations, parallelism 1.
        self.password_hasher = _PASSWORD_HASHER
        self.dummy_password_hash = _DUMMY_PASSWORD_HASH

    def hash_password(self, password: str) -> str:
        return self.password_hasher.hash(password)

    def verify_password(self, password_hash: str, password: str) -> bool:
        try:
            return self.password_hasher.verify(password_hash, password)
        except (VerifyMismatchError, VerificationError, InvalidHashError):
            return False

    def create_access_token(self, user_id: str, role: str) -> tuple[str, int]:
        now = utc_now()
        expires = now + timedelta(minutes=self.settings.access_token_minutes)
        token = jwt.encode(
            {
                "sub": user_id,
                "role": role,
                "type": "access",
                "iat": now,
                "exp": expires,
                "iss": self.settings.jwt_issuer,
                "aud": self.settings.jwt_audience,
                "jti": str(uuid4()),
            },
            self.settings.jwt_secret,
            algorithm="HS256",
        )
        return token, int((expires - now).total_seconds())

    def create_refresh_token(
        self, user_id: str, family_id: str | None = None
    ) -> tuple[str, RefreshTokenClaims]:
        now = utc_now()
        expires = now + timedelta(days=self.settings.refresh_token_days)
        claims = RefreshTokenClaims(
            user_id=user_id,
            jti=str(uuid4()),
            family_id=family_id or str(uuid4()),
            expires_at=int(expires.timestamp()),
        )
        token = jwt.encode(
            {
                "sub": claims.user_id,
                "jti": claims.jti,
                "family": claims.family_id,
                "type": "refresh",
                "iat": now,
                "exp": expires,
                "iss": self.settings.jwt_issuer,
                "aud": self.settings.jwt_audience,
            },
            self.settings.jwt_secret,
            algorithm="HS256",
        )
        return token, claims

    def decode(self, token: str, expected_type: str) -> dict:
        try:
            payload = jwt.decode(
                token,
                self.settings.jwt_secret,
                algorithms=["HS256"],
                audience=self.settings.jwt_audience,
                issuer=self.settings.jwt_issuer,
                options={"require": ["sub", "type", "iat", "exp", "jti"]},
            )
        except jwt.PyJWTError as exc:
            raise TokenError("Invalid or expired token") from exc
        if payload.get("type") != expected_type:
            raise TokenError("Incorrect token type")
        return payload

    @staticmethod
    def hash_token(token: str) -> str:
        return hashlib.sha256(token.encode()).hexdigest()
