import pytest
from conftest import login, register_member, registered_user, verify_email

from geofishing_api import verification
from geofishing_api.config import Settings
from geofishing_api.emails import EmailMessage
from geofishing_api.emails.message import (
    EmailAddressError,
    dot_stuffed,
    render_mime,
    validate_address,
)
from geofishing_api.emails.sender import DisabledEmailSender, send_best_effort

REGISTRATION = {
    "name": "Angler",
    "email": "angler@example.com",
    "password": "StrongPassword123!",
    "terms_accepted": True,
}


async def register(client) -> dict:
    return await register_member(client, REGISTRATION["email"], REGISTRATION["name"])


async def test_registration_emails_a_code_and_reports_delivery(context):
    client, services = context
    body = await register(client)

    assert body["email"] == "angler@example.com"
    assert body["email_verification_required"] is True
    assert body["verification_email_sent"] is True
    # The account must not exist until the address is proved.
    assert await services.users.by_email("angler@example.com") is None

    message = services.emails.sent_to("angler@example.com")[-1]
    code = services.emails.verification_code("angler@example.com")
    assert code in message.subject
    assert code in message.text
    assert message.html is not None and code in message.html

    record = await services.registrations.get("angler@example.com")
    # Only the fingerprint is stored: the plaintext code exists solely in the email.
    assert code not in str(record["code_hash"])
    # Nor is the password kept in the clear while the registration waits.
    assert REGISTRATION["password"] not in str(record["password_hash"])


async def test_registration_requires_terms_and_persists_the_accepted_version(context):
    client, services = context
    base = {
        "name": "Angler",
        "email": "consent@example.com",
        "password": "StrongPassword123!",
    }
    missing = await client.post("/api/v1/auth/register", json=base)
    rejected = await client.post(
        "/api/v1/auth/register", json={**base, "email": "declined@example.com", "terms_accepted": False}
    )
    assert missing.status_code == rejected.status_code == 422

    await register_member(client, "consent@example.com")
    pending = await services.registrations.get("consent@example.com")
    assert pending is not None
    assert pending["terms_accepted_at"]
    assert pending["terms_version"] == "2026-09-18"

    await verify_email(client, services, "consent@example.com")
    user = await services.users.by_email("consent@example.com")
    assert user is not None
    assert user["terms_accepted_at"] == pending["terms_accepted_at"]
    assert user["terms_version"] == "2026-09-18"


async def test_wrong_code_is_rejected_then_the_right_one_succeeds(context):
    client, services = context
    await register(client)
    code = services.emails.verification_code("angler@example.com")
    wrong = "000000" if code != "000000" else "111111"

    rejected = await client.post(
        "/api/v1/auth/verify-email", json={"email": "angler@example.com", "code": wrong}
    )
    assert rejected.status_code == 400
    record = await services.registrations.get("angler@example.com")
    assert int(record["attempts"]) == 1

    await verify_email(client, services, "angler@example.com")
    user = await services.users.by_email("angler@example.com")
    assert user is not None and user["email_verified_at"] is not None
    assert await services.registrations.get("angler@example.com") is None


async def test_code_is_accepted_with_the_spacing_people_paste(context):
    client, services = context
    await register(client)
    code = services.emails.verification_code("angler@example.com")
    spaced = " ".join(code)

    accepted = await client.post(
        "/api/v1/auth/verify-email", json={"email": "angler@example.com", "code": spaced}
    )
    assert accepted.status_code == 200


async def test_verification_is_idempotent_after_a_lost_response(context):
    client, services = context
    await register(client)
    code = services.emails.verification_code("angler@example.com")
    payload = {"email": "angler@example.com", "code": code}

    first = await client.post("/api/v1/auth/verify-email", json=payload)
    second = await client.post("/api/v1/auth/verify-email", json=payload)
    assert first.status_code == 200
    assert second.status_code == 200
    assert second.json() == first.json()
    # Exactly one account, despite two submissions of the winning code.
    _, total = await services.users.list(None, "angler@example.com", 10, 0)
    assert total == 1


async def test_attempt_limit_locks_the_code_until_a_resend(context):
    client, services = context
    await register(client)
    limit = services.settings.email_verification_max_attempts

    for _ in range(limit):
        rejected = await client.post(
            "/api/v1/auth/verify-email",
            json={"email": "angler@example.com", "code": "000000"},
        )
        assert rejected.status_code == 400

    correct = services.emails.verification_code("angler@example.com")
    locked = await client.post(
        "/api/v1/auth/verify-email", json={"email": "angler@example.com", "code": correct}
    )
    assert locked.status_code == 429

    services.settings.email_verification_resend_seconds = 0
    resend = await client.post(
        "/api/v1/auth/resend-verification", json={"email": "angler@example.com"}
    )
    assert resend.status_code == 200
    record = await services.registrations.get("angler@example.com")
    assert int(record["attempts"]) == 0
    await verify_email(client, services, "angler@example.com")
    assert await services.users.by_email("angler@example.com") is not None


async def test_expired_code_is_rejected(context):
    client, services = context
    await register(client)
    code = services.emails.verification_code("angler@example.com")
    await services.db.execute(
        "UPDATE pending_registrations SET expires_at = ? WHERE email = ?",
        ("2020-01-01T00:00:00.000Z", "angler@example.com"),
    )

    expired = await client.post(
        "/api/v1/auth/verify-email", json={"email": "angler@example.com", "code": code}
    )
    assert expired.status_code == 400


async def test_a_resend_retires_the_previous_code(context, monkeypatch):
    client, services = context
    await register(client)
    first_code = services.emails.verification_code("angler@example.com")
    services.settings.email_verification_resend_seconds = 0
    # Pinned so the assertion cannot pass by accident when two draws collide.
    monkeypatch.setattr(verification, "generate_code", lambda: "424242")

    await client.post("/api/v1/auth/resend-verification", json={"email": "angler@example.com"})
    assert services.emails.verification_code("angler@example.com") == "424242"

    stale = await client.post(
        "/api/v1/auth/verify-email",
        json={"email": "angler@example.com", "code": first_code},
    )
    assert stale.status_code == 400
    assert (
        await client.post(
            "/api/v1/auth/verify-email",
            json={"email": "angler@example.com", "code": "424242"},
        )
    ).status_code == 200


async def test_resend_is_throttled_and_never_reveals_account_existence(context):
    client, services = context
    await register(client)
    sent_after_registration = len(services.emails.sent_to("angler@example.com"))

    throttled = await client.post(
        "/api/v1/auth/resend-verification", json={"email": "angler@example.com"}
    )
    unknown = await client.post(
        "/api/v1/auth/resend-verification", json={"email": "nobody@example.com"}
    )

    assert throttled.status_code == unknown.status_code == 200
    assert throttled.json() == unknown.json()
    assert len(services.emails.sent_to("angler@example.com")) == sent_after_registration
    assert services.emails.sent_to("nobody@example.com") == []


async def test_resend_does_nothing_for_an_already_verified_account(context):
    client, services = context
    await register(client)
    await verify_email(client, services, "angler@example.com")
    services.settings.email_verification_resend_seconds = 0
    before = len(services.emails.sent_to("angler@example.com"))

    await client.post("/api/v1/auth/resend-verification", json={"email": "angler@example.com"})
    assert len(services.emails.sent_to("angler@example.com")) == before


async def test_unknown_address_and_wrong_code_share_one_response(context):
    client, services = context
    await register(client)

    unknown = await client.post(
        "/api/v1/auth/verify-email", json={"email": "nobody@example.com", "code": "123456"}
    )
    wrong = await client.post(
        "/api/v1/auth/verify-email", json={"email": "angler@example.com", "code": "654321"}
    )
    assert unknown.status_code == wrong.status_code == 400
    assert unknown.json() == wrong.json()


async def test_approval_emails_the_member_and_rejection_says_so(context):
    client, services = context
    user = await registered_user(client, services, "angler@example.com")
    admin = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {admin['access_token']}"}

    approved = await client.post(
        f"/api/v1/admin/users/{user['id']}/approve", headers=headers
    )
    assert approved.status_code == 200
    message = services.emails.sent_to("angler@example.com")[-1]
    assert message.subject == "Your GeoFishing account is approved"
    assert "approved" in message.text

    other = await registered_user(client, services, "other@example.com", name="Other")
    rejected = await client.post(
        f"/api/v1/admin/users/{other['id']}/reject", headers=headers
    )
    assert rejected.status_code == 200
    assert "not approved" in services.emails.sent_to("other@example.com")[-1].subject


async def test_a_failing_mail_server_does_not_fail_the_request(context, monkeypatch):
    client, services = context

    async def explode(_message):
        raise RuntimeError("relay refused the connection")

    monkeypatch.setattr(services.emails, "send", explode)
    response = await client.post("/api/v1/auth/register", json=REGISTRATION)

    assert response.status_code == 201
    # The parked registration exists, so the app can offer "resend" instead of
    # stranding a half-finished signup.
    assert response.json()["verification_email_sent"] is False
    assert await services.registrations.get("angler@example.com") is not None


async def test_suspended_and_rejected_accounts_still_report_status_after_verifying(context):
    client, services = context
    user = await registered_user(client, services, "angler@example.com")
    admin = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {admin['access_token']}"}
    await client.post(f"/api/v1/admin/users/{user['id']}/reject", headers=headers)

    denied = await client.post("/api/v1/auth/login", json={
        "email": "angler@example.com", "password": "StrongPassword123!",
    })
    assert denied.status_code == 403
    assert denied.json()["detail"] == "Account is rejected"


async def test_disabled_sender_reports_that_nothing_was_delivered():
    sender = DisabledEmailSender()
    delivered = await send_best_effort(
        sender, EmailMessage(to="angler@example.com", subject="Hi", text="Body")
    )
    assert delivered is False


def test_settings_reject_a_from_address_less_smtp_configuration():
    with pytest.raises(ValueError, match="APP_EMAIL_FROM_ADDRESS"):
        Settings(_env_file=None, env="test", smtp_host="smtp.example.com")


def test_settings_reject_plaintext_credentials():
    with pytest.raises(ValueError, match="credentials in the clear"):
        Settings(
            _env_file=None,
            env="test",
            smtp_host="smtp.example.com",
            email_from_address="no-reply@example.com",
            smtp_security="none",
            smtp_username="user",
            smtp_password="secret",
        )


def test_rendered_message_is_a_complete_mime_document():
    payload = render_mime(
        EmailMessage(
            to="angler@example.com",
            subject="Kód 123456",
            text="Hello\nWorld",
            html="<p>Hello</p>",
        ),
        from_address="no-reply@geofishing.example",
        from_name="GeoFishing Associacion",
    )
    headers, _, body = payload.partition("\r\n\r\n")

    assert "From: \"GeoFishing Associacion\" <no-reply@geofishing.example>" in headers
    assert "To: angler@example.com" in headers
    # A non-ASCII subject must be word-encoded rather than sent as raw UTF-8.
    assert "Subject: =?utf-8?B?" in headers
    assert "@geofishing.example>" in headers  # Message-ID uses the sender's domain
    assert "multipart/alternative" in headers
    assert 'Content-Type: text/plain; charset="utf-8"' in body
    assert 'Content-Type: text/html; charset="utf-8"' in body
    assert payload.count("\n") == payload.count("\r\n")


def test_header_injection_is_impossible():
    for hostile in (
        "angler@example.com\r\nBcc: victim@example.com",
        "angler@example.com, victim@example.com",
        "not-an-address",
    ):
        with pytest.raises(EmailAddressError):
            validate_address(hostile)


def test_dot_stuffing_protects_the_data_terminator():
    assert dot_stuffed("a\r\n.\r\nb") == "a\r\n..\r\nb"
    assert dot_stuffed(".leading") == "..leading"
    assert dot_stuffed("no dots here") == "no dots here"
