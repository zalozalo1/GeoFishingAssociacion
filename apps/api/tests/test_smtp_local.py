"""End-to-end cover for the Uvicorn/Docker SMTP transport.

`smtplib` is exercised against a real listening socket rather than a mock, so the
envelope, headers, and encoded body are checked as a receiving server sees them.
TLS is out of scope here: the handshake belongs to `ssl`, not to this adapter.
"""

import socket
import threading

import pytest

from geofishing_api.config import Settings
from geofishing_api.emails import EmailMessage
from geofishing_api.emails.sender import EmailDeliveryError
from geofishing_api.emails.smtp import SmtpEmailSender

MESSAGE = EmailMessage(
    to="angler@example.com",
    subject="742119 is your GeoFishing verification code",
    text="Hello Angler,\n\n    742119\n",
    html="<p>742119</p>",
)


def _angle_address(command: str) -> str:
    """Read the path out of MAIL FROM/RCPT TO, ignoring ESMTP parameters like SIZE=."""
    return command[command.index("<") + 1 : command.index(">")]


class RecordingSmtpServer:
    """A single-connection SMTP server that captures one envelope and its DATA."""

    def __init__(self, *, reject_recipient: bool = False) -> None:
        self.socket = socket.socket()
        self.socket.bind(("127.0.0.1", 0))
        self.socket.listen(1)
        self.port = self.socket.getsockname()[1]
        self.reject_recipient = reject_recipient
        self.mail_from: str | None = None
        self.rcpt_to: list[str] = []
        self.data = ""
        self._thread = threading.Thread(target=self._serve, daemon=True)

    def __enter__(self) -> "RecordingSmtpServer":
        self._thread.start()
        return self

    def __exit__(self, *_exc) -> None:
        self._thread.join(timeout=10)
        self.socket.close()

    def _serve(self) -> None:
        connection, _ = self.socket.accept()
        with connection, connection.makefile("rwb") as stream:
            stream.write(b"220 test.local ESMTP\r\n")
            stream.flush()
            in_data = False
            body: list[str] = []
            for raw in stream:
                line = raw.decode("utf-8", "replace")
                if in_data:
                    if line.rstrip("\r\n") == ".":
                        in_data = False
                        self.data = "".join(body)
                        stream.write(b"250 OK queued\r\n")
                        stream.flush()
                        continue
                    # Undo dot-stuffing exactly as a receiving server must.
                    body.append(line[1:] if line.startswith("..") else line)
                    continue
                command = line.strip()
                upper = command.upper()
                if upper.startswith("EHLO"):
                    stream.write(b"250-test.local\r\n250 SIZE 1000000\r\n")
                elif upper.startswith("MAIL FROM:"):
                    self.mail_from = _angle_address(command)
                    stream.write(b"250 OK\r\n")
                elif upper.startswith("RCPT TO:"):
                    if self.reject_recipient:
                        stream.write(b"550 5.1.1 No such user\r\n")
                    else:
                        self.rcpt_to.append(_angle_address(command))
                        stream.write(b"250 OK\r\n")
                elif upper == "DATA":
                    in_data = True
                    stream.write(b"354 Send it\r\n")
                elif upper in {"QUIT", "RSET"}:
                    stream.write(b"221 Bye\r\n")
                    stream.flush()
                    return
                else:
                    stream.write(b"250 OK\r\n")
                stream.flush()


def settings(port: int) -> Settings:
    return Settings(
        _env_file=None,
        env="test",
        smtp_host="127.0.0.1",
        smtp_port=port,
        smtp_security="none",
        smtp_timeout_seconds=10,
        email_from_address="no-reply@geofishing.example",
        email_from_name="GeoFishing Associacion",
    )


async def test_message_reaches_a_real_smtp_server_intact():
    with RecordingSmtpServer() as server:
        await SmtpEmailSender(settings(server.port)).send(MESSAGE)

    assert server.mail_from == "no-reply@geofishing.example"
    assert server.rcpt_to == ["angler@example.com"]
    headers, _, body = server.data.partition("\r\n\r\n")
    assert 'From: "GeoFishing Associacion" <no-reply@geofishing.example>' in headers
    assert "To: angler@example.com" in headers
    assert "742119 is your GeoFishing verification code" in headers
    assert "multipart/alternative" in headers
    # Both alternatives survive the base64 round trip the transport applies.
    assert body.count("Content-Transfer-Encoding: base64") == 2


async def test_a_refused_recipient_raises_a_delivery_error():
    with RecordingSmtpServer(reject_recipient=True) as server:
        sender = SmtpEmailSender(settings(server.port))
        with pytest.raises(EmailDeliveryError, match="SMTP delivery failed"):
            await sender.send(MESSAGE)


async def test_an_unreachable_server_raises_a_delivery_error():
    closed = socket.socket()
    closed.bind(("127.0.0.1", 0))
    port = closed.getsockname()[1]
    closed.close()

    sender = SmtpEmailSender(settings(port))
    with pytest.raises(EmailDeliveryError, match="SMTP delivery failed"):
        await sender.send(MESSAGE)
