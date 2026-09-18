"""An account exists only once its address is proved.

The previous flow inserted into `users` at registration, so abandoning the code screen
left a row that occupied the address forever: a second attempt answered "an account with
this email already exists" and the address could never be registered again.
"""

from conftest import login, register_member, registered_user, verify_email

EMAIL = "angler@example.com"
PASSWORD = "StrongPassword123!"


async def let_the_code_go_stale(services, email: str = EMAIL) -> None:
    """Age the parked attempt past the resend window, as waiting a minute would.

    Registering again inside that window is answered without mailing anything, so that the
    code already in the person's inbox keeps working. Every "starting over" test below is
    about what happens *after* it, which is the only time a repeat attempt replaces
    anything.
    """
    await services.db.execute(
        "UPDATE pending_registrations SET sent_at = ? WHERE email = ?",
        ("2020-01-01T00:00:00.000Z", email),
    )


async def test_abandoned_registration_can_simply_be_repeated(context):
    client, services = context
    await register_member(client, EMAIL, name="First Try")
    first_code = services.emails.verification_code(EMAIL)

    # Walk away without entering the code, then start over with the same address.
    await let_the_code_go_stale(services)
    again = await client.post("/api/v1/auth/register", json={
        "name": "Second Try", "email": EMAIL, "password": PASSWORD,
        "terms_accepted": True,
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
    await let_the_code_go_stale(services)
    await client.post("/api/v1/auth/register", json={
        "name": "Angler", "email": EMAIL, "password": "ADifferentPassword456!",
        "terms_accepted": True,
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
        "terms_accepted": True,
    })
    assert retried.status_code == 201
    await verify_email(client, services, EMAIL)
    assert await services.users.by_email(EMAIL) is not None


async def test_a_verified_account_still_blocks_reregistration(context):
    client, services = context
    await registered_user(client, services, EMAIL)

    conflict = await client.post("/api/v1/auth/register", json={
        "name": "Impostor", "email": EMAIL, "password": "YetAnotherPassword789!",
        "terms_accepted": True,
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


async def test_registering_again_at_once_neither_mails_nor_replaces_anything(context):
    client, services = context
    await register_member(client, EMAIL, name="First Try", password=PASSWORD)
    code = services.emails.verification_code(EMAIL)

    # `resend-verification` has always been throttled. `register` reaches the same code by
    # the same route and was not, so it would mail any address on demand, without limit.
    # The loop stays inside `REGISTER_PER_ADDRESS`; exhausting that budget is its own test.
    for _ in range(4):
        repeated = await client.post("/api/v1/auth/register", json={
            "name": "Someone Else", "email": EMAIL, "password": "ADifferentPassword456!",
            "terms_accepted": True,
        })
        assert repeated.status_code == 201, repeated.text
        # Truthful, and the same answer for every caller: a code for this address is out.
        assert repeated.json()["verification_email_sent"] is True
    assert len(services.emails.sent_to(EMAIL)) == 1

    # The parked attempt is untouched, so the code already delivered still works and still
    # belongs to the registration that asked for it.
    accepted = await client.post(
        "/api/v1/auth/verify-email", json={"email": EMAIL, "code": code}
    )
    assert accepted.status_code == 200
    user = await services.users.by_email(EMAIL)
    assert user is not None and user["name"] == "First Try"


async def test_a_superseded_code_cannot_create_the_account_it_no_longer_describes(context):
    client, services = context
    await register_member(client, EMAIL, name="First Try", password=PASSWORD)
    first_code = services.emails.verification_code(EMAIL)

    # Someone else starts a registration for the same address once the window has passed.
    # The victim's inbox still holds the first code, and the account it would create now
    # carries the second registrant's password -- unless the code is bound to the
    # registration that issued it.
    await let_the_code_go_stale(services)
    await client.post("/api/v1/auth/register", json={
        "name": "Someone Else", "email": EMAIL, "password": "ADifferentPassword456!",
        "terms_accepted": True,
    })
    second_code = services.emails.verification_code(EMAIL)

    if first_code != second_code:
        rejected = await client.post(
            "/api/v1/auth/verify-email", json={"email": EMAIL, "code": first_code}
        )
        assert rejected.status_code == 400
    assert await services.users.by_email(EMAIL) is None

    accepted = await client.post(
        "/api/v1/auth/verify-email", json={"email": EMAIL, "code": second_code}
    )
    assert accepted.status_code == 200
