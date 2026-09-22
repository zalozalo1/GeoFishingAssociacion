"""Bounded housekeeping, carried by the requests that create the work.

Several tables grow on their own and nothing ever shrank them: `refresh_tokens` gained a
row per login and per refresh and only ever soft-revoked, `pending_registrations` kept
every signup nobody came back to finish, `rate_limits` keeps a row per caller per budget,
and object storage kept every file whose delete failed in a moment when the log was the
only thing that noticed.

The obvious answer is a scheduler, and neither runtime this API is deployed on has one that
covers the other: a Worker `scheduled()` handler would not run for the Docker deployment,
and the Docker deployment has no cron of its own. So the sweep rides along with the auth
requests that produce these rows in the first place -- an interval apart, never on every
request, and never able to fail one. Every pass is indexed, bounded by a batch size, and
idempotent, so running it too often costs a lookup that matches nothing.
"""

import logging
import time
from datetime import timedelta

from geofishing_api.time import isoformat, utc_now

logger = logging.getLogger(__name__)

#: How long one runtime instance waits between passes. Instances keep their own clock;
#: overlapping passes are harmless because each one only deletes what it claims.
SWEEP_INTERVAL_SECONDS = 900
#: Per-pass ceilings. The point is to stay ahead of the growth rate, not to catch up in one
#: request: a backlog is worked off over successive passes rather than in a single stall.
EXPIRED_TOKEN_BATCH = 200
ABANDONED_REGISTRATION_BATCH = 100
ORPHANED_OBJECT_BATCH = 50
STALE_RATE_LIMIT_BATCH = 500
CHAT_RETENTION_BATCH = 200
CHAT_ATTACHMENT_RETENTION_BATCH = 25
#: How far past its code's expiry an unfinished signup is kept. `resend-verification` reads
#: the parked row for the name and password hash it needs, so cutting at the code's own
#: expiry would turn "my code ran out" into "start over".
ABANDONED_REGISTRATION_RETENTION = timedelta(days=7)
#: How far past a rate-limit window's close its counter is kept. Well beyond the longest
#: budget, so a row is only ever removed once it can no longer be the current window.
STALE_RATE_LIMIT_RETENTION = timedelta(hours=6)

_next_sweep_at = 0.0


def _reset_schedule() -> None:
    """Make the next `sweep_if_due` call run a pass. For tests."""
    global _next_sweep_at
    _next_sweep_at = 0.0


async def purge_expired_tokens(services) -> int:
    return await services.refresh_tokens.purge_expired(isoformat(utc_now()), EXPIRED_TOKEN_BATCH)


async def purge_abandoned_registrations(services) -> int:
    cutoff = isoformat(utc_now() - ABANDONED_REGISTRATION_RETENTION)
    return await services.registrations.purge_abandoned(cutoff, ABANDONED_REGISTRATION_BATCH)


async def purge_stale_rate_limits(services) -> int:
    cutoff = int((utc_now() - STALE_RATE_LIMIT_RETENTION).timestamp())
    return await services.rate_limits.purge_stale(cutoff, STALE_RATE_LIMIT_BATCH)


async def retry_orphaned_objects(services) -> int:
    """Try again to delete objects whose removal failed when their row was removed.

    The batch is deleted in one call because both storage adapters take a list, so a pass
    costs a single round trip rather than one per key. That also means a failure is only
    known for the batch, not per key: every key in it is counted as tried, which pushes a
    genuinely undeletable one behind the rest on the next pass instead of letting it block
    them forever.
    """
    pending = await services.cleanup.due(ORPHANED_OBJECT_BATCH)
    keys = [str(row["storage_key"]) for row in pending]
    if not keys:
        return 0
    try:
        await services.photos.delete_many(keys)
    except Exception:
        logger.exception("Retrying %d orphaned object(s) failed", len(keys))
        await services.cleanup.record_attempt(keys, isoformat(utc_now()))
        return 0
    await services.cleanup.forget(keys)
    return len(keys)


async def purge_chat_retention(services) -> dict[str, int]:
    now = isoformat(utc_now())
    storage_keys = await services.chats.purge_expired_attachments(
        now, CHAT_ATTACHMENT_RETENTION_BATCH
    )
    # Metadata is removed with a guarded status predicate first, so a concurrent message
    # can never lose bytes it just claimed. Storage deletion is retried from the existing
    # orphan ledger if R2/local disk is temporarily unavailable.
    await delete_or_defer(services, storage_keys, "expired chat attachments")
    removed = await services.chats.purge_retention(now, CHAT_RETENTION_BATCH)
    removed["chat_attachments"] = sum(not key.endswith(".preview") for key in storage_keys)
    return removed


async def sweep(services) -> dict[str, int]:
    """Run one bounded pass of every sweep, reporting what each one removed."""
    removed = {
        "expired_tokens": await purge_expired_tokens(services),
        "abandoned_registrations": await purge_abandoned_registrations(services),
        "stale_rate_limits": await purge_stale_rate_limits(services),
        "orphaned_objects": await retry_orphaned_objects(services),
    }
    removed.update(await purge_chat_retention(services))
    return removed


async def sweep_if_due(services) -> None:
    """Run a pass if this instance has not run one recently. Never raises.

    The schedule is advanced before the work starts, so two requests arriving together do
    not both sweep, and a pass that throws does not put the instance into a retry loop on
    every subsequent request.
    """
    global _next_sweep_at
    now = time.monotonic()
    if now < _next_sweep_at:
        return
    _next_sweep_at = now + SWEEP_INTERVAL_SECONDS
    try:
        removed = await sweep(services)
    except Exception:
        # Housekeeping must never be the reason a member cannot sign in.
        logger.exception("Housekeeping sweep failed")
        return
    if any(removed.values()):
        logger.info("Housekeeping sweep removed %s", removed)


async def delete_or_defer(services, keys: list[str], reason: str) -> None:
    """Delete objects nothing points at any more, writing down whatever will not go.

    Every caller here has already committed the database write that orphaned these bytes,
    so failing the request now would report a delete that did happen as one that did not.
    Recording the keys instead keeps the request honest and still gets the bytes removed:
    the sweep above retries them until they are gone.
    """
    wanted = [key for key in keys if key]
    if not wanted:
        return
    try:
        await services.photos.delete_many(wanted)
        return
    except Exception:
        logger.exception("Deferred cleanup of %d object(s) for %s", len(wanted), reason)
    try:
        await services.cleanup.record(wanted, reason, isoformat(utc_now()))
    except Exception:
        # Nothing left to fall back on; the log is the last record of these keys.
        logger.exception("Could not record orphaned object(s) for %s", reason)
