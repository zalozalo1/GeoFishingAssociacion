from conftest import login

from geofishing_api.config import Settings
from geofishing_api.security import SecurityService


async def test_pending_registration_requires_admin_approval(context):
    client, _ = context
    register = await client.post("/api/v1/auth/register", json={
        "name": "Angler", "email": "angler@example.com", "password": "StrongPassword123!",
    })
    assert register.status_code == 201
    assert register.json()["user"]["status"] == "pending"
    denied = await client.post("/api/v1/auth/login", json={
        "email": "angler@example.com", "password": "StrongPassword123!",
    })
    assert denied.status_code == 403

    admin = await login(client, "admin@example.com", "AdminPassword123!")
    user_id = register.json()["user"]["id"]
    approved = await client.post(
        f"/api/v1/admin/users/{user_id}/approve",
        headers={"Authorization": f"Bearer {admin['access_token']}"},
    )
    assert approved.status_code == 200
    assert approved.json()["user"]["status"] == "active"
    await login(client, "angler@example.com", "StrongPassword123!")


async def test_registration_trims_name_and_rejects_blank(context):
    client, _ = context
    blank = await client.post("/api/v1/auth/register", json={
        "name": "   ", "email": "blank@example.com", "password": "StrongPassword123!",
    })
    assert blank.status_code == 422
    trimmed = await client.post("/api/v1/auth/register", json={
        "name": "  River Angler  ", "email": "trimmed@example.com",
        "password": "StrongPassword123!",
    })
    assert trimmed.status_code == 201
    assert trimmed.json()["user"]["name"] == "River Angler"


async def test_admin_state_machine_and_server_authorization(context):
    client, _ = context
    registered = await client.post("/api/v1/auth/register", json={
        "name": "New", "email": "new@example.com", "password": "StrongPassword123!",
    })
    user_id = registered.json()["user"]["id"]
    admin = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {admin['access_token']}"}
    invalid = await client.post(f"/api/v1/admin/users/{user_id}/suspend", headers=headers)
    assert invalid.status_code == 409
    assert (await client.post(f"/api/v1/admin/users/{user_id}/reject", headers=headers)).status_code == 200
    terminal = await client.post(f"/api/v1/admin/users/{user_id}/approve", headers=headers)
    assert terminal.status_code == 409
    self_suspend = await client.post(
        "/api/v1/admin/users/00000000-0000-4000-8000-000000000001/suspend", headers=headers
    )
    assert self_suspend.status_code == 409


async def test_refresh_rotation_detects_reuse(context):
    client, _ = context
    first = await login(client, "admin@example.com", "AdminPassword123!")
    rotated = await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert rotated.status_code == 200
    reused = await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert reused.status_code == 401
    family_revoked = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": rotated.json()["refresh_token"]}
    )
    assert family_revoked.status_code == 401


async def test_suspension_revokes_tokens_and_access(context):
    client, _ = context
    registered = await client.post("/api/v1/auth/register", json={
        "name": "Active Angler", "email": "active@example.com", "password": "StrongPassword123!",
    })
    user_id = registered.json()["user"]["id"]
    admin = await login(client, "admin@example.com", "AdminPassword123!")
    admin_headers = {"Authorization": f"Bearer {admin['access_token']}"}
    await client.post(f"/api/v1/admin/users/{user_id}/approve", headers=admin_headers)
    angler = await login(client, "active@example.com", "StrongPassword123!")
    await client.post(f"/api/v1/admin/users/{user_id}/suspend", headers=admin_headers)
    denied_access = await client.get(
        "/api/v1/auth/me", headers={"Authorization": f"Bearer {angler['access_token']}"}
    )
    denied_refresh = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": angler["refresh_token"]}
    )
    assert denied_access.status_code == 403
    assert denied_refresh.status_code == 401


def test_security_service_construction_performs_no_password_hash(monkeypatch):
    def unexpected_hash(*_args, **_kwargs):
        raise AssertionError("request service construction must not perform Argon2 hashing")

    monkeypatch.setattr("geofishing_api.security.PasswordHasher.hash", unexpected_hash)
    service = SecurityService(Settings(_env_file=None, env="test"))
    assert service.dummy_password_hash.startswith("$argon2id$")
