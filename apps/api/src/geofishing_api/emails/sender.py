import logging
from typing import Protocol, runtime_checkable

from geofishing_api.emails.message import EmailMessage

logger = logging.getLogger(__name__)


class EmailDeliveryError(RuntimeError):
    """The message could not be handed to the SMTP server."""


def check_credentials(username: str | None, password: str | None) -> None:
    """Half a credential pair is a mail misconfiguration, not a reason to fail requests.

    Raised from `send` rather than validated in `Settings` so a typo in one SMTP
    variable cannot take every API route down on the Worker runtime, where settings
    are rebuilt per request.
    """
    if bool(username) != bool(password):
        raise EmailDeliveryError(
            "APP_SMTP_USERNAME and APP_SMTP_PASSWORD must both be set, or both be empty"
        )


@runtime_checkable
class EmailSender(Protocol):
    enabled: bool

    async def send(self, message: EmailMessage) -> None: ...


class DisabledEmailSender:
    """Used when no SMTP host is configured.

    Development and test runs still need to complete a verification flow, so the
    rendered message is logged instead of dropped. `enabled` stays False so callers
    never tell a user that mail was delivered when it was not.
    """

    enabled = False

    async def send(self, message: EmailMessage) -> None:
        logger.info(
            "SMTP is not configured; email not sent.\nTo: %s\nSubject: %s\n%s",
            message.to,
            message.subject,
            message.text,
        )


async def send_best_effort(sender: EmailSender, message: EmailMessage) -> bool:
    """Deliver without letting a mail outage fail the surrounding API request."""
    try:
        await sender.send(message)
    except Exception:
        logger.exception("Could not send the %r email", message.subject)
        return False
    return bool(getattr(sender, "enabled", False))
