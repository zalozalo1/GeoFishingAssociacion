"""RFC 5322 rendering shared by every SMTP transport.

The Worker transport speaks SMTP over a raw TCP socket and must hand the server an
exact DATA payload, so serialization lives here instead of inside one adapter. The
stdlib `email` package is deliberately not used: it is expensive to import inside
Pyodide and offers nothing beyond what a base64 alternative body needs.
"""

import base64
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import uuid4

CRLF = "\r\n"
_DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
_MONTHS = (
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
)


class EmailAddressError(ValueError):
    """An address or header value cannot be placed in a message safely."""


@dataclass(frozen=True, slots=True)
class EmailMessage:
    to: str
    subject: str
    text: str
    html: str | None = None


def encode_header(value: str) -> str:
    """Return a header-safe value, base64 word-encoded when it is not plain ASCII."""
    if "\r" in value or "\n" in value:
        raise EmailAddressError("Header values must not contain line breaks")
    if value.isascii():
        return value
    return f"=?utf-8?B?{base64.b64encode(value.encode()).decode('ascii')}?="


def validate_address(address: str) -> str:
    """Reject anything that could smuggle extra headers or SMTP commands."""
    candidate = address.strip()
    if (
        not candidate
        or not candidate.isascii()
        or any(character in candidate for character in "\r\n<>,; ")
        or candidate.count("@") != 1
        or candidate.startswith("@")
        or candidate.endswith("@")
    ):
        raise EmailAddressError(f"Invalid email address: {address!r}")
    return candidate


def format_sender(address: str, display_name: str | None) -> str:
    address = validate_address(address)
    if not display_name:
        return address
    name = encode_header(display_name)
    if not name.startswith("=?"):
        # A quoted-string display name must not carry a bare quote or backslash.
        name = '"' + name.replace("\\", "").replace('"', "") + '"'
    return f"{name} <{address}>"


def rfc5322_date(moment: datetime) -> str:
    moment = moment.astimezone(UTC)
    return (
        f"{_DAYS[moment.weekday()]}, {moment.day:02d} {_MONTHS[moment.month - 1]} "
        f"{moment.year} {moment.hour:02d}:{moment.minute:02d}:{moment.second:02d} +0000"
    )


def _base64_body(text: str) -> str:
    encoded = base64.b64encode(text.replace("\r\n", "\n").encode()).decode("ascii")
    return CRLF.join(encoded[index : index + 76] for index in range(0, len(encoded), 76))


def render_mime(
    message: EmailMessage,
    *,
    from_address: str,
    from_name: str | None = None,
    now: datetime | None = None,
) -> str:
    """Serialize one message into the exact bytes-as-text an SMTP DATA command carries."""
    recipient = validate_address(message.to)
    sender = validate_address(from_address)
    domain = sender.rsplit("@", 1)[1]
    headers = [
        f"From: {format_sender(sender, from_name)}",
        f"To: {recipient}",
        f"Subject: {encode_header(message.subject)}",
        f"Date: {rfc5322_date(now or datetime.now(UTC))}",
        f"Message-ID: <{uuid4().hex}@{domain}>",
        "MIME-Version: 1.0",
        "Auto-Submitted: auto-generated",
    ]
    if message.html is None:
        headers += [
            'Content-Type: text/plain; charset="utf-8"',
            "Content-Transfer-Encoding: base64",
        ]
        return CRLF.join([*headers, "", _base64_body(message.text)])

    boundary = f"gfa-{uuid4().hex}"
    parts = [
        f'Content-Type: multipart/alternative; boundary="{boundary}"',
        "",
        f"--{boundary}",
        'Content-Type: text/plain; charset="utf-8"',
        "Content-Transfer-Encoding: base64",
        "",
        _base64_body(message.text),
        f"--{boundary}",
        'Content-Type: text/html; charset="utf-8"',
        "Content-Transfer-Encoding: base64",
        "",
        _base64_body(message.html),
        f"--{boundary}--",
    ]
    return CRLF.join(headers + parts)


def dot_stuffed(payload: str) -> str:
    """Escape leading dots so no body line can terminate the DATA command early."""
    stuffed = payload.replace(CRLF + ".", CRLF + "..")
    return ".." + stuffed[1:] if stuffed.startswith(".") else stuffed
