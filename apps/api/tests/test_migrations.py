import sqlite3
from pathlib import Path

import pytest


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
