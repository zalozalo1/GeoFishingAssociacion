import re
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from geofishing_api.config import Settings
from geofishing_api.db.sqlite import SQLiteDatabase
from geofishing_api.dependencies import build_services
from geofishing_api.emails import EmailMessage
from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.main import create_app
from geofishing_api.storage.local import LocalPhotoStorage
from geofishing_api.time import isoformat, utc_now


class RecordingEmailSender:
    """Stands in for SMTP so tests can read the code a real user would receive."""

    enabled = True

    def __init__(self) -> None:
        self.messages: list[EmailMessage] = []

    async def send(self, message: EmailMessage) -> None:
        self.messages.append(message)

    def sent_to(self, email: str) -> list[EmailMessage]:
        return [message for message in self.messages if message.to == email]

    def verification_code(self, email: str) -> str:
        for message in reversed(self.sent_to(email)):
            match = re.search(r"(\d{6})", message.text)
            if match:
                return match.group(1)
        raise AssertionError(f"No verification code was emailed to {email}")


async def verify_email(client: AsyncClient, services, email: str) -> dict:
    response = await client.post(
        "/api/v1/auth/verify-email",
        json={"email": email, "code": services.emails.verification_code(email)},
    )
    assert response.status_code == 200, response.text
    return response.json()


async def register_member(
    client: AsyncClient,
    email: str,
    name: str = "Angler",
    password: str = "StrongPassword123!",
) -> dict:
    response = await client.post(
        "/api/v1/auth/register",
        json={"name": name, "email": email, "password": password, "terms_accepted": True},
    )
    assert response.status_code == 201, response.text
    return response.json()


async def registered_user(
    client: AsyncClient,
    services,
    email: str,
    name: str = "Angler",
    password: str = "StrongPassword123!",
) -> dict:
    """Complete both signup steps and return the account verification created."""
    await register_member(client, email, name, password)
    await verify_email(client, services, email)
    user = await services.users.by_email(email)
    assert user is not None, "verification did not create the account"
    return user


@pytest.fixture
async def context(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        env="test",
        database_path=tmp_path / "test.db",
        local_photo_path=tmp_path / "photos",
        jwt_secret="test-secret-with-at-least-thirty-two-characters",
    )
    db = SQLiteDatabase(settings.database_path)
    await db.initialize(Path(__file__).parents[1] / "migrations")
    services = build_services(
        settings, db, LocalPhotoStorage(settings.local_photo_path), RecordingEmailSender()
    )
    now = isoformat(utc_now())
    await services.users.create({
        "id": "00000000-0000-4000-8000-000000000001",
        "name": "Admin",
        "email": "admin@example.com",
        "password_hash": services.security.hash_password("AdminPassword123!"),
        "status": UserStatus.ACTIVE,
        "role": UserRole.ADMIN,
        "email_verified_at": now,
        "created_at": now,
        "updated_at": now,
    })
    app = create_app(local_runtime=False)
    app.state.services = services
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            yield client, services
    finally:
        # The adapter holds its connection open now, so a test that does not close it
        # leaks a worker thread and keeps a handle on the temporary database file.
        await db.close()


async def login(client: AsyncClient, email: str, password: str) -> dict:
    response = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return response.json()

