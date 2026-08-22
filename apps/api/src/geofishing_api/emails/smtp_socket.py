"""SMTP over Cloudflare Workers' outbound TCP sockets.

Pyodide has no socket layer, so `smtplib` cannot run inside a Python Worker. Workers
do expose raw TCP through `cloudflare:sockets`, which is enough to speak the small
subset of SMTP a transactional message needs: EHLO, optional STARTTLS, AUTH, one
envelope, DATA, QUIT.

Cloudflare blocks outbound port 25 unconditionally. Use 587 with STARTTLS or 465
with implicit TLS.
"""

import base64
import logging

from geofishing_api.config import Settings
from geofishing_api.emails.message import (
    CRLF,
    EmailMessage,
    dot_stuffed,
    render_mime,
    validate_address,
)
from geofishing_api.emails.sender import EmailDeliveryError, check_credentials

logger = logging.getLogger(__name__)

BLOCKED_PORTS = frozenset({25})
_MAX_REPLY_BYTES = 64 * 1024


def _js_buffer(data: bytes):
    """Wrap outbound bytes in the Uint8Array the Workers stream writer expects."""
    import js

    buffer = js.Uint8Array.new(len(data))
    buffer.assign(data)
    return buffer


def _chunk_bytes(value) -> bytes:
    """Read one JS buffer as Python bytes across Pyodide buffer APIs."""
    to_bytes = getattr(value, "to_bytes", None)
    if callable(to_bytes):
        return to_bytes()
    return bytes(value.to_py())


def _connect(host: str, port: int, secure_transport: str):
    import js
    from pyodide.ffi import to_js
    from workers import import_from_javascript

    sockets = import_from_javascript("cloudflare:sockets")
    options = to_js(
        {"secureTransport": secure_transport, "allowHalfOpen": False},
        dict_converter=js.Object.fromEntries,
    )
    return sockets.connect(f"{host}:{port}", options)


def _auth_mechanisms(lines: list[bytes]) -> set[str]:
    mechanisms: set[str] = set()
    for line in lines:
        keyword = line[4:].decode("ascii", "replace").upper()
        if keyword.startswith("AUTH"):
            mechanisms.update(keyword[4:].replace("=", " ").split())
    return mechanisms


class _SmtpSession:
    """One SMTP conversation over a Workers socket, with reply framing."""

    def __init__(self, socket) -> None:
        self._socket = socket
        self._reader = socket.readable.getReader()
        self._writer = socket.writable.getWriter()
        self._buffer = bytearray()

    async def _write(self, text: str) -> None:
        await self._writer.write(_js_buffer(text.encode()))

    def _take_reply(self) -> tuple[int, list[bytes]] | None:
        """Return a complete multi-line reply, or None while it is still arriving."""
        lines: list[bytes] = []
        consumed = 0
        view = bytes(self._buffer)
        while True:
            end = view.find(b"\r\n", consumed)
            if end < 0:
                return None
            line = view[consumed:end]
            consumed = end + 2
            lines.append(line)
            # A continuation line is "250-text"; the final line uses a space (or is
            # a bare code with no text at all).
            if len(line) == 3 or (len(line) >= 4 and line[3:4] == b" "):
                del self._buffer[:consumed]
                try:
                    return int(lines[-1][:3]), lines
                except ValueError as exc:
                    raise EmailDeliveryError(
                        f"Malformed SMTP reply: {lines[-1]!r}"
                    ) from exc

    async def read_reply(self) -> tuple[int, list[bytes]]:
        while True:
            reply = self._take_reply()
            if reply is not None:
                return reply
            if len(self._buffer) > _MAX_REPLY_BYTES:
                raise EmailDeliveryError("SMTP server sent an oversized reply")
            result = await self._reader.read()
            if result.done:
                raise EmailDeliveryError("SMTP server closed the connection")
            self._buffer.extend(_chunk_bytes(result.value))

    async def expect(self, accepted: tuple[int, ...], label: str) -> list[bytes]:
        code, lines = await self.read_reply()
        if code not in accepted:
            detail = lines[-1].decode("ascii", "replace") if lines else ""
            raise EmailDeliveryError(f"SMTP {label} was rejected: {detail}")
        return lines

    async def command(
        self, line: str, accepted: tuple[int, ...], label: str
    ) -> list[bytes]:
        await self._write(line + CRLF)
        return await self.expect(accepted, label)

    async def upgrade_to_tls(self) -> None:
        if self._buffer:
            # Anything buffered before the handshake was injected ahead of TLS and
            # would otherwise be replayed as if the server had sent it inside the
            # protected session.
            raise EmailDeliveryError("SMTP server pipelined data before STARTTLS")
        self._reader.releaseLock()
        self._writer.releaseLock()
        self._socket = self._socket.startTls()
        self._reader = self._socket.readable.getReader()
        self._writer = self._socket.writable.getWriter()

    async def send_data(self, payload: str) -> None:
        await self.command("DATA", (354,), "DATA")
        await self._write(dot_stuffed(payload) + CRLF + "." + CRLF)
        await self.expect((250,), "message body")

    async def close(self) -> None:
        try:
            self._reader.releaseLock()
            self._writer.releaseLock()
        except Exception:  # pragma: no cover - best-effort teardown
            logger.debug("Could not release SMTP stream locks", exc_info=True)
        try:
            await self._socket.close()
        except Exception:  # pragma: no cover - best-effort teardown
            logger.debug("Could not close the SMTP socket", exc_info=True)


class WorkersSmtpEmailSender:
    enabled = True

    def __init__(self, settings: Settings) -> None:
        self.host = str(settings.smtp_host)
        self.port = settings.smtp_port
        self.security = settings.smtp_security
        self.username = settings.smtp_username
        self.password = settings.smtp_password
        self.from_address = validate_address(str(settings.email_from_address))
        self.from_name = settings.email_from_name
        self.client_domain = self.from_address.rsplit("@", 1)[1]

    async def send(self, message: EmailMessage) -> None:
        check_credentials(self.username, self.password)
        if self.port in BLOCKED_PORTS:
            raise EmailDeliveryError(
                "Cloudflare Workers cannot open outbound port 25. "
                "Use port 587 with STARTTLS or 465 with implicit TLS."
            )
        recipient = validate_address(message.to)
        payload = render_mime(
            message, from_address=self.from_address, from_name=self.from_name
        )
        transport = {"ssl": "on", "starttls": "starttls", "none": "off"}[self.security]
        try:
            socket = _connect(self.host, self.port, transport)
        except Exception as exc:
            raise EmailDeliveryError(f"Could not reach {self.host}:{self.port}: {exc}") from exc

        session = _SmtpSession(socket)
        try:
            await session.expect((220,), "greeting")
            lines = await session.command(
                f"EHLO {self.client_domain}", (250,), "EHLO"
            )
            if self.security == "starttls":
                await session.command("STARTTLS", (220,), "STARTTLS")
                await session.upgrade_to_tls()
                lines = await session.command(
                    f"EHLO {self.client_domain}", (250,), "EHLO"
                )
            if self.username and self.password:
                await self._authenticate(session, _auth_mechanisms(lines))
            await session.command(
                f"MAIL FROM:<{self.from_address}>", (250,), "MAIL FROM"
            )
            await session.command(f"RCPT TO:<{recipient}>", (250, 251), "RCPT TO")
            await session.send_data(payload)
            await session.command("QUIT", (221,), "QUIT")
        except EmailDeliveryError:
            raise
        except Exception as exc:
            raise EmailDeliveryError(f"SMTP session failed: {exc}") from exc
        finally:
            await session.close()

    async def _authenticate(self, session: _SmtpSession, mechanisms: set[str]) -> None:
        if self.security == "none":
            # Credentials would cross the wire in the clear.
            raise EmailDeliveryError("Refusing to send SMTP credentials without TLS")
        username = str(self.username)
        password = str(self.password)
        if "LOGIN" in mechanisms and "PLAIN" not in mechanisms:
            await session.command("AUTH LOGIN", (334,), "AUTH LOGIN")
            await session.command(
                base64.b64encode(username.encode()).decode("ascii"),
                (334,),
                "AUTH username",
            )
            await session.command(
                base64.b64encode(password.encode()).decode("ascii"),
                (235,),
                "AUTH password",
            )
            return
        credential = base64.b64encode(
            b"\0" + username.encode() + b"\0" + password.encode()
        ).decode("ascii")
        await session.command(f"AUTH PLAIN {credential}", (235,), "AUTH PLAIN")
