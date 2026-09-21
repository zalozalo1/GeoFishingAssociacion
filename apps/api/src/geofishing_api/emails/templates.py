"""Message bodies for the transactional emails the association sends."""

from geofishing_api.emails.message import EmailMessage

_STYLE = (
    "font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;"
    "color:#12212e;line-height:1.6;font-size:16px"
)
_CODE_STYLE = (
    "display:inline-block;padding:14px 26px;border-radius:12px;background:#eef6f2;"
    "color:#0d6b4f;font-size:32px;font-weight:800;letter-spacing:10px;font-family:monospace"
)


def _escape(value: str) -> str:
    return (
        value.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def verification_email(to: str, name: str, code: str, ttl_minutes: int) -> EmailMessage:
    minutes = f"{ttl_minutes} minute" + ("" if ttl_minutes == 1 else "s")
    text = (
        f"Hello {name},\n\n"
        "Use this code to confirm your email address for GeoFishing Associacion:\n\n"
        f"    {code}\n\n"
        f"The code expires in {minutes}. After your email is confirmed, an administrator "
        "reviews your registration, and you will receive another email as soon as your "
        "account is approved.\n\n"
        "If you did not create this account, you can ignore this message.\n"
    )
    html = (
        f'<div style="{_STYLE}">'
        f"<p>Hello {_escape(name)},</p>"
        "<p>Use this code to confirm your email address for "
        "<strong>GeoFishing Associacion</strong>:</p>"
        f'<p><span style="{_CODE_STYLE}">{_escape(code)}</span></p>'
        f"<p>The code expires in {minutes}. After your email is confirmed, an administrator "
        "reviews your registration, and you will receive another email as soon as your "
        "account is approved.</p>"
        "<p style=\"color:#6b7a86;font-size:14px\">If you did not create this account, "
        "you can ignore this message.</p>"
        "</div>"
    )
    return EmailMessage(
        to=to,
        subject=f"{code} is your GeoFishing verification code",
        text=text,
        html=html,
    )


def password_reset_email(to: str, name: str, code: str, ttl_minutes: int) -> EmailMessage:
    minutes = f"{ttl_minutes} minute" + ("" if ttl_minutes == 1 else "s")
    text = (
        f"Hello {name},\n\n"
        "Use this code to reset your GeoFishing Associacion password:\n\n"
        f"    {code}\n\n"
        f"The code expires in {minutes}. If you did not request a password reset, you "
        "can ignore this message; your password has not changed.\n"
    )
    html = (
        f'<div style="{_STYLE}">'
        f"<p>Hello {_escape(name)},</p>"
        "<p>Use this code to reset your <strong>GeoFishing Associacion</strong> password:</p>"
        f'<p><span style="{_CODE_STYLE}">{_escape(code)}</span></p>'
        f"<p>The code expires in {minutes}.</p>"
        '<p style="color:#6b7a86;font-size:14px">If you did not request a password reset, '
        "you can ignore this message; your password has not changed.</p>"
        "</div>"
    )
    return EmailMessage(
        to=to, subject=f"{code} is your GeoFishing password reset code", text=text, html=html
    )


def approval_email(to: str, name: str) -> EmailMessage:
    text = (
        f"Hello {name},\n\n"
        "Your GeoFishing Associacion registration has been approved by an administrator. "
        "Your account is now active: open the app and sign in with your email address and "
        "password to start logging trips.\n\n"
        "Tight lines!\n"
    )
    html = (
        f'<div style="{_STYLE}">'
        f"<p>Hello {_escape(name)},</p>"
        "<p>Your <strong>GeoFishing Associacion</strong> registration has been approved by "
        "an administrator. Your account is now active.</p>"
        "<p>Open the app and sign in with your email address and password to start logging "
        "trips.</p>"
        "<p>Tight lines!</p>"
        "</div>"
    )
    return EmailMessage(
        to=to, subject="Your GeoFishing account is approved", text=text, html=html
    )


def pending_registration_email(to: str, name: str, email: str) -> EmailMessage:
    text = (
        "A new GeoFishing Associacion registration is awaiting approval.\n\n"
        f"Name: {name}\n"
        f"Email: {email}\n\n"
        "Open the admin dashboard's Pending registrations page to review the account.\n"
    )
    html = (
        f'<div style="{_STYLE}">'
        "<p>A new <strong>GeoFishing Associacion</strong> registration is awaiting approval.</p>"
        f"<p><strong>Name:</strong> {_escape(name)}<br>"
        f"<strong>Email:</strong> {_escape(email)}</p>"
        "<p>Open the admin dashboard's <strong>Pending registrations</strong> page "
        "to review the account.</p>"
        "</div>"
    )
    return EmailMessage(
        to=to, subject="GeoFishing registration awaiting approval", text=text, html=html
    )


def rejection_email(to: str, name: str) -> EmailMessage:
    text = (
        f"Hello {name},\n\n"
        "An administrator has reviewed your GeoFishing Associacion registration and could "
        "not approve it at this time. If you believe this was a mistake, please contact the "
        "association.\n"
    )
    html = (
        f'<div style="{_STYLE}">'
        f"<p>Hello {_escape(name)},</p>"
        "<p>An administrator has reviewed your <strong>GeoFishing Associacion</strong> "
        "registration and could not approve it at this time.</p>"
        "<p>If you believe this was a mistake, please contact the association.</p>"
        "</div>"
    )
    return EmailMessage(
        to=to, subject="Your GeoFishing registration was not approved", text=text, html=html
    )
