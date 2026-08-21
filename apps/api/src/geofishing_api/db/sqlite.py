from pathlib import Path

import aiosqlite

from geofishing_api.db.base import Params, QueryResult


class SQLiteDatabase:
    def __init__(self, path: Path) -> None:
        self.path = path

    async def initialize(self, migrations_path: Path) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        async with aiosqlite.connect(self.path) as connection:
            await connection.execute("PRAGMA foreign_keys = ON")
            await connection.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations "
                "(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)"
            )
            for migration in sorted(migrations_path.glob("*.sql")):
                row = await (await connection.execute(
                    "SELECT 1 FROM schema_migrations WHERE version = ?", (migration.name,)
                )).fetchone()
                if row is None:
                    await connection.executescript(migration.read_text(encoding="utf-8"))
                    await connection.execute(
                        "INSERT INTO schema_migrations(version, applied_at) "
                        "VALUES (?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
                        (migration.name,),
                    )
            await connection.commit()

    async def _connect(self) -> aiosqlite.Connection:
        connection = await aiosqlite.connect(self.path)
        connection.row_factory = aiosqlite.Row
        await connection.execute("PRAGMA foreign_keys = ON")
        await connection.execute("PRAGMA busy_timeout = 5000")
        return connection

    async def execute(self, sql: str, params: Params = ()) -> QueryResult:
        connection = await self._connect()
        try:
            cursor = await connection.execute(sql, params)
            await connection.commit()
            return QueryResult(
                rows_affected=max(cursor.rowcount, 0),
                last_row_id=cursor.lastrowid,
            )
        finally:
            await connection.close()

    async def fetch_one(self, sql: str, params: Params = ()) -> dict | None:
        connection = await self._connect()
        try:
            row = await (await connection.execute(sql, params)).fetchone()
            return dict(row) if row else None
        finally:
            await connection.close()

    async def fetch_all(self, sql: str, params: Params = ()) -> list[dict]:
        connection = await self._connect()
        try:
            rows = await (await connection.execute(sql, params)).fetchall()
            return [dict(row) for row in rows]
        finally:
            await connection.close()

    async def batch(self, statements: list[tuple[str, Params]]) -> list[QueryResult]:
        connection = await self._connect()
        results: list[QueryResult] = []
        try:
            await connection.execute("BEGIN IMMEDIATE")
            for sql, params in statements:
                cursor = await connection.execute(sql, params)
                rows = []
                if cursor.description is not None:
                    rows = [dict(row) for row in await cursor.fetchall()]
                results.append(
                    QueryResult(max(cursor.rowcount, 0), cursor.lastrowid, rows)
                )
            await connection.commit()
            return results
        except Exception:
            await connection.rollback()
            raise
        finally:
            await connection.close()
