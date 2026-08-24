import argparse
import asyncio

from geofishing_api.config import get_settings
from geofishing_api.db.sqlite import SQLiteDatabase
from geofishing_api.time import isoformat, utc_now


async def promote(email: str) -> None:
    settings = get_settings()
    db = SQLiteDatabase(settings.database_path)
    now = isoformat(utc_now())
    # A hand-bootstrapped administrator has no way to receive a code when SMTP is not
    # configured locally, so promotion also settles the email-verification gate.
    result = await db.execute(
        "UPDATE users SET role='admin', status='active', "
        "email_verified_at=COALESCE(email_verified_at, ?), updated_at=? WHERE email=?",
        (now, now, email.strip().lower()),
    )
    await db.close()
    if result.rows_affected != 1:
        raise SystemExit("No matching local user; register the account first")
    print(f"Promoted {email.strip().lower()} to an active local administrator")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Promote one existing local user")
    parser.add_argument("email")
    asyncio.run(promote(parser.parse_args().email))
