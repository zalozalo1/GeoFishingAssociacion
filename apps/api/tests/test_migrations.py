import sqlite3
import tomllib
from pathlib import Path

import pytest


def test_wrangler_uses_the_d1_migration_ledger():
    config_path = Path(__file__).parents[1] / "wrangler.toml.example"
    config = tomllib.loads(config_path.read_text(encoding="utf-8"))
    database = config["d1_databases"][0]

    assert database["binding"] == "DB"
    assert database["migrations_dir"] == "migrations"
    assert database["migrations_table"] == "d1_migrations"


def test_catch_review_migration_preserves_existing_trip_data():
    migrations = Path(__file__).parents[1] / "migrations"
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    try:
        connection.executescript((migrations / "0001_initial.sql").read_text(encoding="utf-8"))
        connection.executescript(
            (migrations / "0002_trip_weather_context.sql").read_text(encoding="utf-8")
        )
        connection.execute(
            "INSERT INTO users(id,name,email,password_hash,status,role,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (
                "user-1", "Angler", "angler@example.com", "hash", "active", "user",
                "2026-08-01T08:00:00.000Z", "2026-08-01T08:00:00.000Z",
            ),
        )
        connection.execute(
            "INSERT INTO trips(id,user_id,spot_name,fishing_mode,latitude,longitude,equipment,"
            "initial_bait,current_bait,notes,started_at,finished_at,version,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "trip-1", "user-1", "Lake", "shore", 41.7, 44.8, "Rod", "Worm", "Worm",
                "original notes", "2026-08-01T08:00:00.000Z", "2026-08-01T12:00:00.000Z", 3,
                "2026-08-01T12:00:00.000Z",
            ),
        )

        connection.executescript(
            (migrations / "0003_trip_catch_review.sql").read_text(encoding="utf-8")
        )

        row = connection.execute(
            "SELECT spot_name,notes,version,catch_rating,catch_review FROM trips WHERE id=?",
            ("trip-1",),
        ).fetchone()
        assert dict(row) == {
            "spot_name": "Lake", "notes": "original notes", "version": 3,
            "catch_rating": None, "catch_review": None,
        }
        connection.execute(
            "UPDATE trips SET catch_rating=?,catch_review=? WHERE id=?",
            (5, "A memorable day", "trip-1"),
        )
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute("UPDATE trips SET catch_rating=? WHERE id=?", (6, "trip-1"))
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute("UPDATE trips SET catch_review=? WHERE id=?", ("x" * 2001, "trip-1"))
    finally:
        connection.close()


def test_weather_metrics_migration_adds_constrained_nullable_columns():
    migrations = Path(__file__).parents[1] / "migrations"
    connection = sqlite3.connect(":memory:")
    try:
        for name in (
            "0001_initial.sql", "0002_trip_weather_context.sql",
            "0003_trip_catch_review.sql", "0004_trip_weather_metrics.sql",
            "0005_trip_weather_description.sql",
        ):
            connection.executescript((migrations / name).read_text(encoding="utf-8"))
        columns = {row[1] for row in connection.execute("PRAGMA table_info(trips)")}
        assert {"air_temperature_c", "wind_speed_kph", "weather_description"} <= columns
    finally:
        connection.close()


def test_refresh_issued_at_migration_backfills_existing_tokens():
    migrations = Path(__file__).parents[1] / "migrations"
    connection = sqlite3.connect(":memory:")
    try:
        connection.executescript((migrations / "0001_initial.sql").read_text(encoding="utf-8"))
        connection.execute(
            "INSERT INTO users(id,name,email,password_hash,status,role,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (
                "user-1", "Angler", "angler@example.com", "hash", "active", "user",
                "2026-08-01T08:00:00.000Z", "2026-08-01T08:00:00.000Z",
            ),
        )
        connection.execute(
            "INSERT INTO refresh_tokens(jti,family_id,user_id,token_hash,expires_at,created_at) "
            "VALUES(?,?,?,?,?,?)",
            (
                "token-1", "family-1", "user-1", "fingerprint",
                "2026-08-31T08:00:00.000Z", "2026-08-01T08:00:00.000Z",
            ),
        )

        connection.executescript(
            (migrations / "0007_refresh_token_issued_at.sql").read_text(encoding="utf-8")
        )

        row = connection.execute(
            "SELECT issued_at FROM refresh_tokens WHERE jti='token-1'"
        ).fetchone()
        assert row == (1_785_571_200,)
    finally:
        connection.close()


def test_email_verification_migration_backfills_pre_existing_accounts():
    migrations = Path(__file__).parents[1] / "migrations"
    connection = sqlite3.connect(":memory:")
    try:
        connection.executescript((migrations / "0001_initial.sql").read_text(encoding="utf-8"))
        connection.execute(
            "INSERT INTO users(id,name,email,password_hash,status,role,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (
                "user-1", "Angler", "angler@example.com", "hash", "active", "user",
                "2026-08-01T08:00:00.000Z", "2026-08-01T08:00:00.000Z",
            ),
        )

        connection.executescript(
            (migrations / "0008_email_verification.sql").read_text(encoding="utf-8")
        )

        # Accounts created before verification existed must not be locked out of login,
        # which now refuses any user whose email_verified_at is NULL.
        assert connection.execute(
            "SELECT email_verified_at FROM users WHERE id='user-1'"
        ).fetchone() == ("2026-08-01T08:00:00.000Z",)

        connection.execute(
            "INSERT INTO email_verifications(user_id,code_hash,expires_at,sent_at,created_at) "
            "VALUES(?,?,?,?,?)",
            (
                "user-1", "fingerprint", "2026-08-01T08:15:00.000Z",
                "2026-08-01T08:00:00.000Z", "2026-08-01T08:00:00.000Z",
            ),
        )
        assert connection.execute(
            "SELECT attempts FROM email_verifications WHERE user_id='user-1'"
        ).fetchone() == (0,)

        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("DELETE FROM users WHERE id='user-1'")
        # The challenge is worthless without its account and must not outlive it.
        assert connection.execute("SELECT COUNT(*) FROM email_verifications").fetchone() == (0,)
    finally:
        connection.close()


def test_pending_registration_migration_rescues_unverified_accounts():
    migrations = Path(__file__).parents[1] / "migrations"
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        for name in ("0001_initial.sql", "0008_email_verification.sql"):
            connection.executescript((migrations / name).read_text(encoding="utf-8"))
        connection.execute("PRAGMA foreign_keys = ON")
        for user_id, email, verified in (
            ("user-1", "confirmed@example.com", "2026-08-01T08:00:00.000Z"),
            ("user-2", "abandoned@example.com", None),
        ):
            connection.execute(
                "INSERT INTO users(id,name,email,password_hash,status,role,email_verified_at,"
                "created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    user_id, "Angler", email, f"hash-for-{user_id}", "pending", "user",
                    verified, "2026-08-01T08:00:00.000Z", "2026-08-01T08:00:00.000Z",
                ),
            )

        connection.executescript(
            (migrations / "0009_pending_registrations.sql").read_text(encoding="utf-8")
        )

        # The unverified account leaves `users` and stops occupying its address.
        assert [row[0] for row in connection.execute("SELECT email FROM users")] == [
            "confirmed@example.com"
        ]
        rescued = connection.execute(
            "SELECT * FROM pending_registrations WHERE email='abandoned@example.com'"
        ).fetchone()
        # Name and password survive so the person can finish with a fresh code.
        assert rescued["name"] == "Angler"
        assert rescued["password_hash"] == "hash-for-user-2"
        # The carried-over challenge is unusable: expired, and '' matches no HMAC.
        assert rescued["code_hash"] == ""
        assert rescued["expires_at"] == "2026-08-01T08:00:00.000Z"
        # The verified account is not moved.
        assert connection.execute(
            "SELECT COUNT(*) FROM pending_registrations WHERE email='confirmed@example.com'"
        ).fetchone()[0] == 0
        # The standalone challenge table is gone.
        assert connection.execute(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='email_verifications'"
        ).fetchone()[0] == 0
    finally:
        connection.close()
