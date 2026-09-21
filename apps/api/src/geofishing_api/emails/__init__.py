import logging

from geofishing_api.config import Settings
from geofishing_api.emails.message import EmailMessage
from geofishing_api.emails.sender import (
    DisabledEmailSender,
    EmailDeliveryError,
    EmailSender,
    send_best_effort,
)
from geofishing_api.emails.templates import (
    approval_email,
    password_reset_email,
    pending_registration_email,
    rejection_email,
    verification_email,
)

logger = logging.getLogger(__name__)

__all__ = [
    "DisabledEmailSender",
    "EmailDeliveryError",
    "EmailMessage",
    "EmailSender",
    "approval_email",
    "build_email_sender",
    "password_reset_email",
    "pending_registration_email",
    "rejection_email",
    "send_best_effort",
    "verification_email",
]


def build_email_sender(settings: Settings, *, workers_runtime: bool = False) -> EmailSender:
    """Pick the SMTP transport the current runtime can actually open a socket with."""
    if not settings.smtp_configured:
        # Built per request on the Worker runtime, so the noise belongs on the send
        # path (DisabledEmailSender logs the whole message) rather than here.
        return DisabledEmailSender()
    if workers_runtime:
        from geofishing_api.emails.smtp_socket import WorkersSmtpEmailSender

        return WorkersSmtpEmailSender(settings)
    from geofishing_api.emails.smtp import SmtpEmailSender

    return SmtpEmailSender(settings)
