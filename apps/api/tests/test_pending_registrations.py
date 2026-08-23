"""An account exists only once its address is proved.

The previous flow inserted into `users` at registration, so abandoning the code screen
left a row that occupied the address forever: a second attempt answered "an account with
this email already exists" and the address could never be registered again.
"""

from conftest import login, register_member, registered_user, verify_email

EMAIL = "angler@example.com"
PASSWORD = "StrongPassword123!"


async def test_abandoned_registration_can_simply_be_repeated(context):
    client, services = context
    await register_member(client, EMAIL, name="First Try")
    first_code = services.emails.verification_code(EMAIL)

    # Walk away without entering the code, then start over with the same address.
    again = await client.post("/api/v1/auth/register", json={
        "name": "Second Try", "email": EMAIL, "password": PASSWORD,
    })
    assert again.status_code == 201, again.text

    second_code = services.emails.verification_code(EMAIL)
    accepted = await client.post(
        "/api/v1/auth/verify-email", json={"email": EMAIL, "code": second_code}
    )
    assert accepted.status_code == 200
    # The newest attempt wins outright, including its name.
    user = await services.users.by_email(EMAIL)
    assert user is not None and user["name"] == "Second Try"
    if first_code != second_code:
        assert await services.registrations.get(EMAIL) is None


async def test_repeating_a_registration_replaces_the_password(context):
    client, services = context
    await register_member(client, EMAIL, password=PASSWORD)
    await client.post("/api/v1/auth/register", json={
        "name": "Angler", "email": EMAIL, "password": "ADifferentPassword456!",
    })
    await verify_email(client, services, EMAIL)

    admin = await login(client, "admin@example.com", "AdminPassword123!")
    user = await services.users.by_email(EMAIL)
    await client.post(
        f"/api/v1/admin/users/{user['id']}/approve",
        headers={"Authorization": f"Bearer {admin['access_token']}"},
    )

    stale = await client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "password": PASSWORD}
    )
    assert stale.status_code == 401
    assert (
        await client.post(
            "/api/v1/auth/login", json={"email": EMAIL, "password": "ADifferentPassword456!"}
        )
    ).status_code == 200


async def test_an_expired_registration_does_not_hold_the_address(context):
    client, services = context
    await register_member(client, EMAIL)
    await services.db.execute(
        "UPDATE pending_registrations SET expires_at = ? WHERE email = ?",
        ("2020-01-01T00:00:00.000Z", EMAIL),
    )

    retried = await client.post("/api/v1/auth/register", json={
        "name": "Angler", "email": EMAIL, "password": PASSWORD,
    })
    assert retried.status_code == 201
    await verify_email(client, services, EMAIL)
    assert await services.users.by_email(EMAIL) is not None


async def test_a_verified_account_still_blocks_reregistration(context):
    client, services = context
    await registered_user(client, services, EMAIL)

    conflict = await client.post("/api/v1/auth/register", json={
        "name": "Impostor", "email": EMAIL, "password": "YetAnotherPassword789!",
    })
    assert conflict.status_code == 409
    assert "already exists" in conflict.json()["detail"]
    # The real account is untouched.
    user = await services.users.by_email(EMAIL)
    assert user["name"] == "Angler"


async def test_signing_in_before_confirming_reopens_the_code_screen(context):
    client, services = context
    await register_member(client, EMAIL, password=PASSWORD)

    # There is no account yet, so the honest status would be 401. Recognising the
    # parked registration's password instead lets the app return to verification.
    blocked = await client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "password": PASSWORD}
    )
    assert blocked.status_code == 403
    assert "not confirmed" in blocked.json()["detail"]

    # A wrong password against the same parked registration must stay indistinguishable
    # from an address nobody has ever used.
    wrong = await client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "password": "WrongPassword000!"}
    )
    unknown = await client.post(
        "/api/v1/auth/login", json={"email": "nobody@example.com", "password": PASSWORD}
    )
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


async def test_admin_never_sees_an_unconfirmed_registration(context):
    client, services = context
    await register_member(client, "waiting@example.com", name="Not Confirmed")
    await registered_user(client, services, EMAIL, name="Confirmed")
    admin = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {admin['access_token']}"}

    listed = await client.get("/api/v1/admin/users?status=pending", headers=headers)
    assert listed.status_code == 200
    emails = [row["email"] for row in listed.json()["items"]]
    assert EMAIL in emails
    assert "waiting@example.com" not in emails

    stats = await client.get("/api/v1/admin/stats", headers=headers)
    # Only the confirmed registration counts toward the approval queue.
    assert stats.json()["pending_users"] == 1


async def test_every_account_in_the_table_is_verified(context):
    client, services = context
    await register_member(client, "waiting@example.com")
    await registered_user(client, services, EMAIL)

    rows, _ = await services.users.list(None, None, 100, 0)
    assert rows and all(row["email_verified_at"] is not None for row in rows)


async def test_resend_works_for_a_registration_that_has_no_account(context):
    client, services = context
    await register_member(client, EMAIL)
    services.settings.email_verification_resend_seconds = 0
    before = len(services.emails.sent_to(EMAIL))

    resent = await client.post("/api/v1/auth/resend-verification", json={"email": EMAIL})
    assert resent.status_code == 200
    assert len(services.emails.sent_to(EMAIL)) == before + 1

    await verify_email(client, services, EMAIL)
    assert await services.users.by_email(EMAIL) is not None
