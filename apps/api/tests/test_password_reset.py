import re

from conftest import login

from geofishing_api import password_reset

EMAIL = "admin@example.com"
OLD_PASSWORD = "AdminPassword123!"
NEW_PASSWORD = "AnEntirelyNewPassword456!"


def latest_reset_code(services, email: str) -> str:
    for message in reversed(services.emails.sent_to(email)):
        if "password reset code" not in message.subject:
            continue
        match = re.search(r"(\d{6})", message.text)
        if match:
            return match.group(1)
    raise AssertionError(f"No password reset code was emailed to {email}")


async def request_reset(client, email: str = EMAIL):
    return await client.post("/api/v1/auth/request-password-reset", json={"email": email})


async def test_reset_request_is_generic_and_stores_only_a_fingerprint(context):
    client, services = context

    known = await request_reset(client)
    unknown = await request_reset(client, "nobody@example.com")

    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json()
    assert services.emails.sent_to("nobody@example.com") == []
    message = services.emails.sent_to(EMAIL)[-1]
    code = latest_reset_code(services, EMAIL)
    assert code in message.subject and code in message.text and code in message.html
    record = await services.password_resets.get(EMAIL)
    assert record is not None
    assert code not in str(record["code_hash"])


async def test_valid_code_changes_password_consumes_code_and_revokes_sessions(context):
    client, services = context
    original_session = await login(client, EMAIL, OLD_PASSWORD)
    await request_reset(client)
    code = latest_reset_code(services, EMAIL)

    changed = await client.post(
        "/api/v1/auth/reset-password",
        json={"email": EMAIL, "code": code, "new_password": NEW_PASSWORD},
    )

    assert changed.status_code == 200
    assert await services.password_resets.get(EMAIL) is None
    assert (await client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "password": OLD_PASSWORD}
    )).status_code == 401
    assert (await client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "password": NEW_PASSWORD}
    )).status_code == 200
    assert (await client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": original_session["refresh_token"]},
    )).status_code == 401


async def test_wrong_unknown_and_expired_codes_share_the_same_failure(context):
    client, services = context
    await request_reset(client)
    code = latest_reset_code(services, EMAIL)
    wrong = "000000" if code != "000000" else "111111"

    unknown = await client.post(
        "/api/v1/auth/reset-password",
        json={"email": "nobody@example.com", "code": wrong, "new_password": NEW_PASSWORD},
    )
    incorrect = await client.post(
        "/api/v1/auth/reset-password",
        json={"email": EMAIL, "code": wrong, "new_password": NEW_PASSWORD},
    )
    assert unknown.status_code == incorrect.status_code == 400
    assert unknown.json() == incorrect.json()
    assert int((await services.password_resets.get(EMAIL))["attempts"]) == 1

    await services.db.execute(
        "UPDATE password_resets SET expires_at=? WHERE email=?",
        ("2020-01-01T00:00:00.000Z", EMAIL),
    )
    expired = await client.post(
        "/api/v1/auth/reset-password",
        json={"email": EMAIL, "code": code, "new_password": NEW_PASSWORD},
    )
    assert expired.status_code == 400
    assert expired.json() == unknown.json()


async def test_resend_cooldown_preserves_code_and_a_later_resend_replaces_it(
    context, monkeypatch
):
    client, services = context
    await request_reset(client)
    first_code = latest_reset_code(services, EMAIL)
    first_count = len(services.emails.sent_to(EMAIL))

    throttled = await request_reset(client)
    assert throttled.status_code == 200
    assert len(services.emails.sent_to(EMAIL)) == first_count

    services.settings.password_reset_resend_seconds = 0
    monkeypatch.setattr(password_reset, "generate_code", lambda: "424242")
    await request_reset(client)
    assert latest_reset_code(services, EMAIL) == "424242"

    stale = await client.post(
        "/api/v1/auth/reset-password",
        json={"email": EMAIL, "code": first_code, "new_password": NEW_PASSWORD},
    )
    assert stale.status_code == 400
    accepted = await client.post(
        "/api/v1/auth/reset-password",
        json={"email": EMAIL, "code": "424242", "new_password": NEW_PASSWORD},
    )
    assert accepted.status_code == 200


async def test_current_password_is_rejected_without_consuming_the_code(context):
    client, services = context
    await request_reset(client)
    code = latest_reset_code(services, EMAIL)

    reused = await client.post(
        "/api/v1/auth/reset-password",
        json={"email": EMAIL, "code": code, "new_password": OLD_PASSWORD},
    )
    assert reused.status_code == 400
    assert await services.password_resets.get(EMAIL) is not None

    changed = await client.post(
        "/api/v1/auth/reset-password",
        json={"email": EMAIL, "code": code, "new_password": NEW_PASSWORD},
    )
    assert changed.status_code == 200


async def test_attempt_limit_requires_a_new_code(context):
    client, services = context
    await request_reset(client)
    correct = latest_reset_code(services, EMAIL)
    wrong = "000000" if correct != "000000" else "111111"

    for _ in range(services.settings.password_reset_max_attempts):
        response = await client.post(
            "/api/v1/auth/reset-password",
            json={"email": EMAIL, "code": wrong, "new_password": NEW_PASSWORD},
        )
        assert response.status_code == 400

    locked = await client.post(
        "/api/v1/auth/reset-password",
        json={"email": EMAIL, "code": correct, "new_password": NEW_PASSWORD},
    )
    assert locked.status_code == 429
