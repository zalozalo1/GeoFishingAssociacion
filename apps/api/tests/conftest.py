from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from geofishing_api.config import Settings
from geofishing_api.db.sqlite import SQLiteDatabase
from geofishing_api.dependencies import build_services
from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.main import create_app
from geofishing_api.storage.local import LocalPhotoStorage
from geofishing_api.time import isoformat, utc_now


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
    services = build_services(settings, db, LocalPhotoStorage(settings.local_photo_path))
    now = isoformat(utc_now())
    await services.users.create({
        "id": "00000000-0000-4000-8000-000000000001",
        "name": "Admin",
        "email": "admin@example.com",
        "password_hash": services.security.hash_password("AdminPassword123!"),
        "status": UserStatus.ACTIVE,
        "role": UserRole.ADMIN,
        "created_at": now,
        "updated_at": now,
    })
    app = create_app(local_runtime=False)
    app.state.services = services
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client, services


async def login(client: AsyncClient, email: str, password: str) -> dict:
    response = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return response.json()

