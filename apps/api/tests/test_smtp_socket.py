"""Protocol-level cover for the Workers SMTP transport.

The transport cannot be exercised on Cloudflare from here, so the JS surface is
replaced with the smallest fakes that behave like `cloudflare:sockets`: a socket
exposing `readable`/`writable` streams, a reader whose `read()` resolves to
`{value, done}`, and `startTls()` returning a fresh socket.
"""

import pytest

from geofishing_api.config import Settings
from geofishing_api.emails import EmailMessage, smtp_socket
from geofishing_api.emails.sender import EmailDeliveryError
from geofishing_api.emails.smtp_socket import (
    WorkersSmtpEmailSender,
    _auth_mechanisms,
)

MESSAGE = EmailMessage(to="angler@example.com", subject="Code 123456", text="Body")


class FakeChunk:
    def __init__(self, data: bytes | None) -> None:
        self.value = FakeBuffer(data) if data is not None else None
        self.done = data is None


class FakeBuffer:
    def __init__(self, data: bytes) -> None:
        self._data = data

    def to_bytes(self) -> bytes:
        return self._data


class FakeReader:
    def __init__(self, script: list[bytes]) -> None:
        self._script = list(script)
        self.released = False

    async def read(self) -> FakeChunk:
        if not self._script:
            return FakeChunk(None)
        return FakeChunk(self._script.pop(0))

    def releaseLock(self) -> None:  # noqa: N802 - mirrors the JS stream API
        self.released = True


class FakeWriter:
    def __init__(self, sink: list[bytes]) -> None:
        self.sink = sink
        self.released = False

    async def write(self, data) -> None:
        self.sink.append(bytes(data))

    def releaseLock(self) -> None:  # noqa: N802 - mirrors the JS stream API
        self.released = True


class FakeStream:
    def __init__(self, endpoint) -> None:
        self._endpoint = endpoint

    def getReader(self):  # noqa: N802 - mirrors the JS stream API
        return self._endpoint

    def getWriter(self):  # noqa: N802 - mirrors the JS stream API
        return self._endpoint


class FakeSocket:
    """One scripted server side; `startTls()` hands back the next script."""

    def __init__(self, scripts: list[list[bytes]], written: list[bytes]) -> None:
        self.scripts = scripts
        self.written = written
        self.reader = FakeReader(scripts.pop(0))
        self.writer = FakeWriter(written)
        self.closed = False
        self.tls_started = False

    @property
    def readable(self):
        return FakeStream(self.reader)

    @property
    def writable(self):
        return FakeStream(self.writer)

    def startTls(self):  # noqa: N802 - mirrors the JS socket API
        self.tls_started = True
        self.reader = FakeReader(self.scripts.pop(0))
        self.writer = FakeWriter(self.written)
        return self

    async def close(self) -> None:
        self.closed = True


def settings(**overrides) -> Settings:
    values = {
        "_env_file": None,
        "env": "test",
        "smtp_host": "smtp.example.com",
        "smtp_port": 587,
        "email_from_address": "no-reply@geofishing.example",
        "email_from_name": "GeoFishing Associacion",
    }
    values.update(overrides)
    return Settings(**values)


def install_socket(monkeypatch, scripts: list[list[bytes]]) -> tuple[FakeSocket, list[bytes]]:
    written: list[bytes] = []
    socket = FakeSocket(scripts, written)
    monkeypatch.setattr(smtp_socket, "_js_buffer", lambda data: data)
    monkeypatch.setattr(
        smtp_socket, "_connect", lambda host, port, transport: socket
    )
    return socket, written


def conversation(written: list[bytes]) -> str:
    return b"".join(written).decode()


async def test_starttls_session_upgrades_authenticates_and_sends(monkeypatch):
    socket, written = install_socket(monkeypatch, [
        [
            b"220 smtp.example.com ESMTP ready\r\n",
            # A multi-line greeting reply must be consumed whole, not line by line.
            b"250-smtp.example.com\r\n250-SIZE 35882577\r\n250 STARTTLS\r\n",
            b"220 Ready to start TLS\r\n",
        ],
        [
            b"250-smtp.example.com\r\n250 AUTH PLAIN LOGIN\r\n",
            b"235 Authentication succeeded\r\n",
            b"250 OK\r\n",
            b"250 Accepted\r\n",
            b"354 End data with <CR><LF>.<CR><LF>\r\n",
            b"250 OK queued\r\n",
            b"221 Bye\r\n",
        ],
    ])
    sender = WorkersSmtpEmailSender(
        settings(smtp_username="postmaster", smtp_password="hunter2")
    )

    await sender.send(MESSAGE)
    transcript = conversation(written)

    assert socket.tls_started is True
    assert socket.closed is True
    assert transcript.count("EHLO geofishing.example\r\n") == 2
    assert "STARTTLS\r\n" in transcript
    assert "AUTH PLAIN AHBvc3RtYXN0ZXIAaHVudGVyMg==\r\n" in transcript
    assert "MAIL FROM:<no-reply@geofishing.example>\r\n" in transcript
    assert "RCPT TO:<angler@example.com>\r\n" in transcript
    assert transcript.endswith("QUIT\r\n")
    assert "\r\n.\r\n" in transcript  # the DATA terminator was written


async def test_login_mechanism_is_used_when_plain_is_not_offered(monkeypatch):
    _, written = install_socket(monkeypatch, [
        [
            b"220 ready\r\n",
            b"250-smtp\r\n250 AUTH LOGIN\r\n",
            b"334 VXNlcm5hbWU6\r\n",
            b"334 UGFzc3dvcmQ6\r\n",
            b"235 ok\r\n",
            b"250 ok\r\n",
            b"250 ok\r\n",
            b"354 go\r\n",
            b"250 queued\r\n",
            b"221 bye\r\n",
        ],
    ])
    sender = WorkersSmtpEmailSender(
        settings(smtp_security="ssl", smtp_port=465, smtp_username="u", smtp_password="p")
    )

    await sender.send(MESSAGE)
    transcript = conversation(written)

    assert "AUTH LOGIN\r\n" in transcript
    assert "dQ==\r\n" in transcript  # base64("u")
    assert "cA==\r\n" in transcript  # base64("p")


async def test_a_rejected_recipient_reports_the_server_reply(monkeypatch):
    socket, _ = install_socket(monkeypatch, [
        [
            b"220 ready\r\n",
            b"250 smtp\r\n",
            b"250 ok\r\n",
            b"550 5.1.1 No such user here\r\n",
        ],
    ])
    sender = WorkersSmtpEmailSender(settings(smtp_security="none"))

    with pytest.raises(EmailDeliveryError, match="No such user"):
        await sender.send(MESSAGE)
    assert socket.closed is True


async def test_a_dropped_connection_is_reported_not_hung(monkeypatch):
    install_socket(monkeypatch, [[b"220 ready\r\n"]])
    sender = WorkersSmtpEmailSender(settings(smtp_security="none"))

    with pytest.raises(EmailDeliveryError, match="closed the connection"):
        await sender.send(MESSAGE)


async def test_data_pipelined_before_starttls_aborts_the_session(monkeypatch):
    install_socket(monkeypatch, [
        [
            b"220 ready\r\n",
            b"250 smtp\r\n",
            # The 220 arrives together with an injected reply for the post-TLS EHLO.
            b"220 go ahead\r\n250 smtp injected\r\n",
        ],
        [b"250 smtp\r\n"],
    ])
    sender = WorkersSmtpEmailSender(settings())

    with pytest.raises(EmailDeliveryError, match="pipelined data before STARTTLS"):
        await sender.send(MESSAGE)


async def test_port_25_is_refused_before_any_connection(monkeypatch):
    socket, written = install_socket(monkeypatch, [[b"220 ready\r\n"]])
    sender = WorkersSmtpEmailSender(settings(smtp_port=25))

    with pytest.raises(EmailDeliveryError, match="port 25"):
        await sender.send(MESSAGE)
    assert written == []


async def test_credentials_are_never_sent_over_a_plaintext_session(monkeypatch):
    install_socket(monkeypatch, [
        [b"220 ready\r\n", b"250-smtp\r\n250 AUTH PLAIN\r\n"],
    ])
    # `Settings` refuses this combination outright, so it can only arise from a
    # sender mutated after construction; the transport still has to fail closed.
    sender = WorkersSmtpEmailSender(
        settings(smtp_security="ssl", smtp_port=465, smtp_username="u", smtp_password="p")
    )
    sender.security = "none"

    with pytest.raises(EmailDeliveryError, match="without TLS"):
        await sender.send(MESSAGE)


async def test_half_a_credential_pair_fails_at_send_time_not_at_startup(monkeypatch):
    # Settings must stay constructible: on the Worker runtime they are rebuilt per
    # request, so a mail typo would otherwise take every API route down.
    _, written = install_socket(monkeypatch, [[b"220 ready\r\n"]])
    sender = WorkersSmtpEmailSender(settings(smtp_username="postmaster"))

    with pytest.raises(EmailDeliveryError, match="both be set"):
        await sender.send(MESSAGE)
    assert written == []


def test_auth_capabilities_are_parsed_from_either_ehlo_spelling():
    assert _auth_mechanisms([b"250-AUTH PLAIN LOGIN", b"250 SIZE 1"]) == {"PLAIN", "LOGIN"}
    assert _auth_mechanisms([b"250 AUTH=LOGIN CRAM-MD5"]) == {"LOGIN", "CRAM-MD5"}
    assert _auth_mechanisms([b"250 SIZE 100"]) == set()
