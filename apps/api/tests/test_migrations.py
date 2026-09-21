import shutil
import sqlite3
import tomllib
from pathlib import Path

import pytest

from geofishing_api.db.sqlite import SQLiteDatabase


def test_password_reset_migration_enforces_one_challenge_and_cascades_with_user():
    migrations = Path(__file__).parents[1] / "migrations"
    connection = sqlite3.connect(":memory:")
    try:
        for migration in sorted(migrations.glob("*.sql")):
            connection.executescript(migration.read_text(encoding="utf-8"))
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute(
            "INSERT INTO users(id,name,email,password_hash,status,role,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            ("user-1", "Angler", "angler@example.com", "hash", "active", "user", "now", "now"),
        )
        connection.execute(
            "INSERT INTO password_resets(email,user_id,code_hash,expires_at,sent_at,created_at) "
            "VALUES(?,?,?,?,?,?)",
            ("angler@example.com", "user-1", "fingerprint", "later", "now", "now"),
        )
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                "INSERT INTO password_resets(email,user_id,code_hash,expires_at,sent_at,created_at) "
                "VALUES(?,?,?,?,?,?)",
                ("ANGLER@example.com", "user-1", "other", "later", "now", "now"),
            )
        connection.execute("DELETE FROM users WHERE id='user-1'")
        assert connection.execute("SELECT COUNT(*) FROM password_resets").fetchone() == (0,)
    finally:
        connection.close()


def test_shared_spot_migration_groups_only_conservative_matches_and_preserves_snapshots():
    migrations = Path(__file__).parents[1] / "migrations"
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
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
        rows = (
            ("trip-a", " North Dock ", 41.700001, 44.800001, 7),
            ("trip-b", "north dock", 41.700002, 44.800002, 4),
            ("trip-c", "North Dock", 41.700019, 44.800019, 3),
            ("trip-d", "Different name", 41.700001, 44.800001, 2),
        )
        for trip_id, name, latitude, longitude, version in rows:
            connection.execute(
                "INSERT INTO trips(id,user_id,spot_name,fishing_mode,latitude,longitude,equipment,"
                "initial_bait,current_bait,notes,started_at,finished_at,version,updated_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    trip_id, "user-1", name, "shore", latitude, longitude, "Rod", "Worm",
                    "Worm", "snapshot", "2026-08-01T08:00:00.000Z",
                    "2026-08-01T12:00:00.000Z", version, "2026-08-01T12:00:00.000Z",
                ),
            )
        for migration in sorted(migrations.glob("*.sql")):
            if migration.name != "0001_initial.sql":
                connection.executescript(migration.read_text(encoding="utf-8"))

        migrated = connection.execute(
            "SELECT id,spot_id,spot_name,latitude,longitude,version FROM trips ORDER BY id"
        ).fetchall()
        assert migrated[0]["spot_id"] == migrated[1]["spot_id"]
        assert migrated[2]["spot_id"] != migrated[0]["spot_id"]
        assert migrated[3]["spot_id"] != migrated[0]["spot_id"]
        assert [(row["spot_name"], row["version"]) for row in migrated] == [
            (row[1], row[4]) for row in rows
        ]

        indexes = {row[1] for row in connection.execute("PRAGMA index_list('fishing_spots')")}
        trip_indexes = {row[1] for row in connection.execute("PRAGMA index_list('trips')")}
        assert "idx_fishing_spots_active_coordinates" in indexes
        assert "idx_trips_spot_started_live" in trip_indexes
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []
    finally:
        connection.close()


async def test_local_runner_upgrades_a_recorded_legacy_spot_migration(tmp_path):
    """Reproduce a Docker volume that shipped the earlier `spots` schema."""
    migrations = Path(__file__).parents[1] / "migrations"
    legacy_migrations = tmp_path / "legacy-migrations"
    legacy_migrations.mkdir()
    for migration in sorted(migrations.glob("*.sql")):
        if migration.name >= "0016_shared_fishing_spots.sql":
            break
        shutil.copy2(migration, legacy_migrations / migration.name)

    database_path = tmp_path / "legacy.db"
    db = SQLiteDatabase(database_path)
    await db.initialize(legacy_migrations)
    await db.batch(
        [
            (
                "INSERT INTO users(id,name,email,password_hash,status,role,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?,?,?)",
                (
                    "user-1", "Angler", "angler@example.com", "hash", "active", "user",
                    "2026-08-01T08:00:00.000Z", "2026-08-01T08:00:00.000Z",
                ),
            ),
            (
                "INSERT INTO spots(id,name,latitude,longitude,created_by,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?,?)",
                (
                    "legacy-spot", "Legacy Dock", 41.7, 44.8, "user-1",
                    "2026-08-01T08:00:00.000Z", "2026-08-01T08:00:00.000Z",
                ),
            ),
            (
                "INSERT INTO trips(id,user_id,spot_id,spot_name,fishing_mode,latitude,longitude,"
                "equipment,initial_bait,current_bait,notes,started_at,finished_at,version,updated_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    "trip-1", "user-1", "legacy-spot", "Historical spelling", "shore", 41.7,
                    44.8, "Rod", "Worm", "Worm", "snapshot", "2026-08-01T08:00:00.000Z",
                    "2026-08-01T12:00:00.000Z", 9, "2026-08-01T12:00:00.000Z",
                ),
            ),
            (
                "INSERT INTO trip_comments(id,trip_id,user_id,body,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?)",
                (
                    "comment-1", "trip-1", "user-1", "keep me",
                    "2026-08-01T12:00:00.000Z", "2026-08-01T12:00:00.000Z",
                ),
            ),
        ]
    )

    await db.initialize(migrations)
    ledger = await db.fetch_one(
        "SELECT version FROM schema_migrations WHERE version='0016_shared_fishing_spots.sql'"
    )
    trip = await db.fetch_one(
        "SELECT id,spot_id,spot_name,latitude,longitude,version FROM trips WHERE id='trip-1'"
    )
    spot = await db.fetch_one("SELECT id,name FROM fishing_spots WHERE id='legacy-spot'")
    comments = await db.fetch_one("SELECT COUNT(*) AS count FROM trip_comments")
    foreign_keys = await db.fetch_all("PRAGMA foreign_key_list(trips)")
    legacy_table = await db.fetch_one(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='spots'"
    )
    await db.close()

    assert ledger == {"version": "0016_shared_fishing_spots.sql"}
    assert trip == {
        "id": "trip-1", "spot_id": "legacy-spot", "spot_name": "Historical spelling",
        "latitude": 41.7, "longitude": 44.8, "version": 9,
    }
    assert spot == {"id": "legacy-spot", "name": "Legacy Dock"}
    assert comments == {"count": 1}
    assert any(row["table"] == "fishing_spots" for row in foreign_keys)
    assert legacy_table is None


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


def test_public_journal_social_migration_preserves_trips_and_constrains_new_tables():
    migrations = Path(__file__).parents[1] / "migrations"
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        for migration in sorted(migrations.glob("*.sql")):
            if migration.name == "0010_public_journal_social.sql":
                break
            connection.executescript(migration.read_text(encoding="utf-8"))
        for suffix in ("1", "2"):
            connection.execute(
                "INSERT INTO users(id,name,email,password_hash,status,role,created_at,"
                "updated_at) VALUES(?,?,?,?,?,?,?,?)",
                (
                    f"user-{suffix}", "Angler", f"angler{suffix}@example.com", "hash",
                    "active", "user", "2026-08-01T08:00:00.000Z", "2026-08-01T08:00:00.000Z",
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
            (migrations / "0010_public_journal_social.sql").read_text(encoding="utf-8")
        )

        # Opening the journal to every member changes no existing trip data.
        row = connection.execute(
            "SELECT user_id,spot_name,notes,version FROM trips WHERE id=?", ("trip-1",)
        ).fetchone()
        assert dict(row) == {
            "user_id": "user-1", "spot_name": "Lake", "notes": "original notes", "version": 3,
        }

        # One reaction per member per trip: reacting again replaces the earlier choice.
        for reaction in ("like", "fish"):
            connection.execute(
                "INSERT INTO trip_reactions(trip_id,user_id,reaction,created_at,updated_at) "
                "VALUES(?,?,?,?,?) ON CONFLICT(trip_id,user_id) DO UPDATE SET "
                "reaction=excluded.reaction",
                ("trip-1", "user-2", reaction, "2026-08-02T08:00:00.000Z",
                 "2026-08-02T08:00:00.000Z"),
            )
        assert connection.execute(
            "SELECT reaction FROM trip_reactions WHERE trip_id=? AND user_id=?",
            ("trip-1", "user-2"),
        ).fetchone()["reaction"] == "fish"
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                "INSERT INTO trip_reactions(trip_id,user_id,reaction,created_at,updated_at) "
                "VALUES(?,?,?,?,?)",
                ("trip-1", "user-1", "applause", "x", "x"),
            )

        for comment_id, parent_id in (("comment-1", None), ("comment-2", "comment-1")):
            connection.execute(
                "INSERT INTO trip_comments(id,trip_id,user_id,parent_id,body,created_at,"
                "updated_at) VALUES(?,?,?,?,?,?,?)",
                (comment_id, "trip-1", "user-2", parent_id, "body",
                 "2026-08-02T08:00:00.000Z", "2026-08-02T08:00:00.000Z"),
            )
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                "INSERT INTO trip_comments(id,trip_id,user_id,parent_id,body,created_at,"
                "updated_at) VALUES(?,?,?,?,?,?,?)",
                ("comment-3", "trip-1", "user-2", None, "", "x", "x"),
            )

        # Deleting a comment takes its replies with it.
        connection.execute("DELETE FROM trip_comments WHERE id='comment-1'")
        assert connection.execute("SELECT COUNT(*) FROM trip_comments").fetchone()[0] == 0

        # Deleting a trip withdraws the conversation attached to it.
        connection.execute(
            "INSERT INTO trip_comments(id,trip_id,user_id,parent_id,body,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?)",
            ("comment-4", "trip-1", "user-2", None, "body", "x", "x"),
        )
        connection.execute("DELETE FROM trips WHERE id='trip-1'")
        assert connection.execute("SELECT COUNT(*) FROM trip_comments").fetchone()[0] == 0
        assert connection.execute("SELECT COUNT(*) FROM trip_reactions").fetchone()[0] == 0

        # The shared feed's ordering predicate has an index that no longer needs a
        # `user_id` prefix; without it a global cursor page degrades to a scan.
        #
        # Only the index's existence is asserted here. This used to explain a bare
        # `SELECT id FROM trips ...` and conclude the feed was covered -- but the feed
        # joins `users` to filter suspended authors, and with that join the planner had
        # quietly stopped using this index at all. Whether the real statement uses it is
        # now checked in `test_query_plans.py`, against the SQL the repository issues.
        assert connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_trips_started_live'"
        ).fetchone() is not None
    finally:
        connection.close()


def test_bait_and_member_migration_backfills_the_existing_single_bait():
    migrations = Path(__file__).parents[1] / "migrations"
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    try:
        for migration in sorted(migrations.glob("*.sql")):
            if migration.name == "0011_trip_baits_members_media.sql":
                break
            connection.executescript(migration.read_text(encoding="utf-8"))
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
                "trip-1", "user-1", "Lake", "shore", 41.7, 44.8, "Rod", "Sweet corn",
                "Sweet corn", "original notes", "2026-08-01T08:00:00.000Z",
                "2026-08-01T12:00:00.000Z", 3, "2026-08-01T12:00:00.000Z",
            ),
        )

        connection.executescript(
            (migrations / "0011_trip_baits_members_media.sql").read_text(encoding="utf-8")
        )

        row = connection.execute(
            "SELECT spot_name,version,baits_json,participant_members_json,initial_bait "
            "FROM trips WHERE id=?",
            ("trip-1",),
        ).fetchone()
        # The single bait a trip already carried becomes its one-item list, and the legacy
        # column keeps holding it so a rollback still reads the trip.
        assert dict(row) == {
            "spot_name": "Lake", "version": 3, "baits_json": '["Sweet corn"]',
            "participant_members_json": "[]", "initial_bait": "Sweet corn",
        }
        assert connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_users_active_name'"
        ).fetchone() is not None
    finally:
        connection.close()


def test_retiring_the_sync_schema_keeps_every_photo_and_indexes_the_comment_count():
    migrations = Path(__file__).parents[1] / "migrations"
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        for migration in sorted(migrations.glob("*.sql")):
            if migration.name == "0013_retire_sync_schema_and_cleanup.sql":
                break
            connection.executescript(migration.read_text(encoding="utf-8"))
            connection.execute("PRAGMA foreign_keys = ON")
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
                "notes", "2026-08-01T08:00:00.000Z", "2026-08-01T12:00:00.000Z", 2,
                "2026-08-01T12:00:00.000Z",
            ),
        )
        connection.execute(
            "INSERT INTO photos(id,user_id,trip_id,storage_key,content_type,byte_size,"
            "captured_at,version,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
            (
                "photo-1", "user-1", "trip-1", "users/user-1/photos/a", "image/jpeg", 1234,
                "2026-08-01T09:00:00.000Z", 1, "2026-08-01T09:00:00.000Z",
            ),
        )

        connection.executescript(
            (migrations / "0013_retire_sync_schema_and_cleanup.sql").read_text(encoding="utf-8")
        )
        connection.execute("PRAGMA foreign_keys = ON")

        # Rebuilding `photos` to shed `catch_id` must not lose a single stored object.
        row = connection.execute("SELECT * FROM photos WHERE id='photo-1'").fetchone()
        assert dict(row) == {
            "id": "photo-1", "user_id": "user-1", "trip_id": "trip-1",
            "storage_key": "users/user-1/photos/a", "content_type": "image/jpeg",
            "byte_size": 1234, "captured_at": "2026-08-01T09:00:00.000Z", "version": 1,
            "deleted_at": None, "updated_at": "2026-08-01T09:00:00.000Z",
        }
        # The rebuild keeps the cascade that withdraws a member's media with their account.
        connection.execute("DELETE FROM users WHERE id='user-1'")
        assert connection.execute("SELECT COUNT(*) FROM photos").fetchone()[0] == 0

        # The four live-session tables are gone, and with them their write-time indexes.
        leftovers = connection.execute(
            "SELECT name FROM sqlite_master WHERE name IN "
            "('trip_events','catches','sync_operations','sync_changes')"
        ).fetchall()
        assert leftovers == []

        # Counting a trip's comments had no index it could use: both existing ones are
        # partial, so the count in TRIP_SELECT scanned the whole table per feed row.
        plan = connection.execute(
            "EXPLAIN QUERY PLAN SELECT COUNT(*) FROM trip_comments cm "
            "JOIN users cu ON cu.id=cm.user_id WHERE cm.trip_id='trip-1' "
            "AND cu.status='active'"
        ).fetchall()
        assert any("idx_trip_comments_trip" in str(dict(step)) for step in plan)

        expiry_plan = connection.execute(
            "EXPLAIN QUERY PLAN SELECT jti FROM refresh_tokens WHERE expires_at<'x' "
            "ORDER BY expires_at LIMIT 10"
        ).fetchall()
        assert any("idx_refresh_tokens_expires" in str(dict(step)) for step in expiry_plan)
    finally:
        connection.close()
