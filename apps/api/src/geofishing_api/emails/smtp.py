"""Blocking `smtplib` transport for the Uvicorn/Docker runtime.

Python Workers cannot use this adapter: Pyodide has no real socket layer. The Worker
runtime uses `geofishing_api.emails.smtp_socket` instead.
"""

import logging

from starlette.concurrency import run_in_threadpool

from geofishing_api.config import Settings
from geofishing_api.emails.message import EmailMessage, render_mime, validate_address
from geofishing_api.emails.sender import EmailDeliveryError, check_credentials

logger = logging.getLogger(__name__)


class SmtpEmailSender:
    enabled = True

    def __init__(self, settings: Settings) -> None:
        self.host = str(settings.smtp_host)
        self.port = settings.smtp_port
        self.security = settings.smtp_security
        self.username = settings.smtp_username
        self.password = settings.smtp_password
        self.timeout = settings.smtp_timeout_seconds
        self.from_address = validate_address(str(settings.email_from_address))
        self.from_name = settings.email_from_name

    async def send(self, message: EmailMessage) -> None:
        check_credentials(self.username, self.password)
        payload = render_mime(
            message, from_address=self.from_address, from_name=self.from_name
        )
        recipient = validate_address(message.to)
        # smtplib blocks the event loop, and one send can take several seconds on a
        # slow relay. Keep it off the loop that is serving other requests.
        await run_in_threadpool(self._send_blocking, recipient, payload)

    def _send_blocking(self, recipient: str, payload: str) -> None:
        # Imported lazily so module import stays cheap and never runs under Pyodide.
        import smtplib
        import ssl

        try:
            if self.security == "ssl":
                client = smtplib.SMTP_SSL(
                    self.host,
                    self.port,
                    timeout=self.timeout,
                    context=ssl.create_default_context(),
                )
            else:
                client = smtplib.SMTP(self.host, self.port, timeout=self.timeout)
            with client:
                client.ehlo()
                if self.security == "starttls":
                    client.starttls(context=ssl.create_default_context())
                    client.ehlo()
                if self.username and self.password:
                    client.login(self.username, self.password)
                client.sendmail(self.from_address, [recipient], payload.encode())
        except (OSError, smtplib.SMTPException) as exc:
            raise EmailDeliveryError(f"SMTP delivery failed: {exc}") from exc
