import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from conftest import login, register_member, registered_user, verify_email

from geofishing_api.config import Settings
from geofishing_api.security import SecurityService, TokenError
from geofishing_api.time import isoformat, utc_now


async def test_pending_registration_requires_admin_approval(context):
    client, services = context
    body = await register_member(client, "angler@example.com")
    assert body["email"] == "angler@example.com"
    # Registration must not have created anything in `users` yet.
    assert await services.users.by_email("angler@example.com") is None
    assert services.emails.sent_to("admin@example.com") == []

    unverified = await client.post("/api/v1/auth/login", json={
        "email": "angler@example.com", "password": "StrongPassword123!",
    })
    assert unverified.status_code == 403
    assert "not confirmed" in unverified.json()["detail"]

    await verify_email(client, services, "angler@example.com")
    user = await services.users.by_email("angler@example.com")
    assert user is not None and user["email_verified_at"] is not None
    assert user["status"] == "pending"
    admin_messages = services.emails.sent_to("admin@example.com")
    assert len(admin_messages) == 1
    assert "awaiting approval" in admin_messages[0].subject
    assert "Angler" in admin_messages[0].text
    assert "angler@example.com" in admin_messages[0].text
    assert "Pending registrations" in admin_messages[0].text
    denied = await client.post("/api/v1/auth/login", json={
        "email": "angler@example.com", "password": "StrongPassword123!",
    })
    assert denied.status_code == 403
    assert denied.json()["detail"] == "Account is pending"

    admin = await login(client, "admin@example.com", "AdminPassword123!")
    approved = await client.post(
        f"/api/v1/admin/users/{user['id']}/approve",
        headers={"Authorization": f"Bearer {admin['access_token']}"},
    )
    assert approved.status_code == 200
    assert approved.json()["user"]["status"] == "active"
    approval = services.emails.sent_to("angler@example.com")[-1]
    assert "approved" in approval.subject
    await login(client, "angler@example.com", "StrongPassword123!")


async def test_only_active_admins_receive_one_notice_per_verified_account(context):
    client, services = context
    now = isoformat(utc_now())
    for email, state in (("other-admin@example.com", "active"),
                         ("suspended-admin@example.com", "suspended")):
        await services.users.create({
            "id": email,
            "name": email,
            "email": email,
            "password_hash": services.security.hash_password("AdminPassword123!"),
            "status": state,
            "role": "admin",
            "email_verified_at": now,
            "created_at": now,
            "updated_at": now,
        })
    await register_member(client, "angler@example.com", name="River <Angler>")
    code = services.emails.verification_code("angler@example.com")
    payload = {"email": "angler@example.com", "code": code}
    first = await client.post("/api/v1/auth/verify-email", json=payload)
    repeat = await client.post("/api/v1/auth/verify-email", json=payload)
    assert first.status_code == repeat.status_code == 200
    assert len(services.emails.sent_to("admin@example.com")) == 1
    assert len(services.emails.sent_to("other-admin@example.com")) == 1
    assert services.emails.sent_to("suspended-admin@example.com") == []
    assert "River &lt;Angler&gt;" in services.emails.sent_to("admin@example.com")[0].html


async def test_registration_trims_name_and_rejects_blank(context):
    client, services = context
    blank = await client.post("/api/v1/auth/register", json={
        "name": "   ", "email": "blank@example.com", "password": "StrongPassword123!",
        "terms_accepted": True,
    })
    assert blank.status_code == 422
    user = await registered_user(
        client, services, "trimmed@example.com", name="  River Angler  "
    )
    assert user["name"] == "River Angler"


async def test_admin_state_machine_and_server_authorization(context):
    client, services = context
    user_id = (await registered_user(client, services, "new@example.com", name="New"))["id"]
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


async def test_refresh_rotation_reuses_exact_successor_during_grace(context):
    client, services = context
    first = await login(client, "admin@example.com", "AdminPassword123!")
    rotated = await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert rotated.status_code == 200
    retried = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert retried.status_code == 200
    assert retried.json()["refresh_token"] == rotated.json()["refresh_token"]

    payload = services.security.decode(first["refresh_token"], "refresh")
    outside_grace = utc_now() - timedelta(
        seconds=services.settings.refresh_rotation_grace_seconds + 1
    )
    await services.db.execute(
        "UPDATE refresh_tokens SET revoked_at=? WHERE jti=?",
        (isoformat(outside_grace), payload["jti"]),
    )
    reused = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert reused.status_code == 401
    family_revoked = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": rotated.json()["refresh_token"]}
    )
    assert family_revoked.status_code == 401


async def test_concurrent_refreshes_return_one_exact_successor(context):
    client, _ = context
    first = await login(client, "admin@example.com", "AdminPassword123!")

    left, right = await asyncio.gather(
        client.post(
            "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
        ),
        client.post(
            "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
        ),
    )

    assert left.status_code == right.status_code == 200
    assert left.json()["refresh_token"] == right.json()["refresh_token"]
    successor_works = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": left.json()["refresh_token"]}
    )
    assert successor_works.status_code == 200


async def test_refresh_grace_hash_mismatch_revokes_family(context):
    client, services = context
    first = await login(client, "admin@example.com", "AdminPassword123!")
    rotated = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    successor = rotated.json()["refresh_token"]
    successor_payload = services.security.decode(successor, "refresh")
    await services.db.execute(
        "UPDATE refresh_tokens SET token_hash=? WHERE jti=?",
        ("0" * 64, successor_payload["jti"]),
    )

    rejected = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert rejected.status_code == 401
    rows = await services.db.fetch_all(
        "SELECT revoked_at FROM refresh_tokens WHERE family_id=?",
        (successor_payload["family"],),
    )
    assert rows and all(row["revoked_at"] for row in rows)


async def test_ancestor_gets_no_grace_after_successor_rotation(context):
    client, _ = context
    first = await login(client, "admin@example.com", "AdminPassword123!")
    second_response = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    second = second_response.json()["refresh_token"]
    third_response = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": second}
    )
    third = third_response.json()["refresh_token"]

    ancestor_reuse = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert ancestor_reuse.status_code == 401
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": third})
    ).status_code == 401


async def test_logout_with_old_token_revokes_current_successor(context):
    client, _ = context
    first = await login(client, "admin@example.com", "AdminPassword123!")
    rotated = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    successor = rotated.json()["refresh_token"]

    logout = await client.post(
        "/api/v1/auth/logout", json={"refresh_token": first["refresh_token"]}
    )
    assert logout.status_code == 200
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": successor})
    ).status_code == 401
    assert (
        await client.post(
            "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
        )
    ).status_code == 401


async def test_logout_removes_only_the_named_push_installation(context):
    client, services = context
    session = await login(client, "admin@example.com", "AdminPassword123!")
    admin = await services.users.by_email("admin@example.com")
    await services.chats.register_device(admin["id"], "this-device", "android", "expo-this")
    await services.chats.register_device(admin["id"], "other-device", "ios", "expo-other")

    response = await client.post(
        "/api/v1/auth/logout",
        json={"refresh_token": session["refresh_token"], "device_id": "this-device"},
    )
    assert response.status_code == 200
    assert await services.db.fetch_all(
        "SELECT device_id FROM chat_push_devices WHERE user_id=? ORDER BY device_id",
        (admin["id"],),
    ) == [{"device_id": "other-device"}]


async def test_suspension_revokes_tokens_and_access(context):
    client, services = context
    user_id = (
        await registered_user(client, services, "active@example.com", name="Active Angler")
    )["id"]
    admin = await login(client, "admin@example.com", "AdminPassword123!")
    admin_headers = {"Authorization": f"Bearer {admin['access_token']}"}
    await client.post(f"/api/v1/admin/users/{user_id}/approve", headers=admin_headers)
    angler = await login(client, "active@example.com", "StrongPassword123!")
    rotated = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": angler["refresh_token"]}
    )
    assert rotated.status_code == 200
    await client.post(f"/api/v1/admin/users/{user_id}/suspend", headers=admin_headers)
    denied_access = await client.get(
        "/api/v1/auth/me", headers={"Authorization": f"Bearer {angler['access_token']}"}
    )
    denied_refresh = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": angler["refresh_token"]}
    )
    denied_successor = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": rotated.json()["refresh_token"]}
    )
    assert denied_access.status_code == 403
    assert denied_refresh.status_code == 401
    assert denied_successor.status_code == 401


def test_security_service_construction_performs_no_password_hash(monkeypatch):
    def unexpected_hash(*_args, **_kwargs):
        raise AssertionError("request service construction must not perform Argon2 hashing")

    monkeypatch.setattr("geofishing_api.security.PasswordHasher.hash", unexpected_hash)
    service = SecurityService(Settings(_env_file=None, env="test"))
    assert service.dummy_password_hash.startswith("$argon2id$")


def test_refresh_token_reconstruction_is_exact_and_fails_closed_on_hash_mismatch():
    service = SecurityService(Settings(_env_file=None, env="test"))
    token, claims = service.create_refresh_token("user-1")
    record = {
        "jti": claims.jti,
        "family_id": claims.family_id,
        "user_id": claims.user_id,
        "issued_at": claims.issued_at,
        "expires_at": isoformat(datetime.fromtimestamp(claims.expires_at, UTC)),
        "token_hash": service.hash_token(token),
    }

    assert service.reconstruct_refresh_token(record) == token
    record["token_hash"] = "0" * 64
    with pytest.raises(TokenError):
        service.reconstruct_refresh_token(record)
