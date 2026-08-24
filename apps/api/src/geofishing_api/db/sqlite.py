import asyncio
from pathlib import Path

import aiosqlite

from geofishing_api.db.base import Params, QueryResult


class SQLiteDatabase:
    """One connection, held open for the life of the process, guarded by a lock.

    Opening a connection is not free: a file open, a fresh page cache, and three PRAGMA
    round trips. The previous adapter paid all of that on every single query -- including
    the `current_user` lookup that runs on every authenticated request, so an ordinary feed
    page opened and closed the database a dozen times.

    Holding one connection instead costs nothing in concurrency that SQLite was not already
    going to charge, because it admits a single writer regardless, and WAL keeps readers
    from waiting on that writer's commit. The lock is what makes the shared handle safe: an
    aiosqlite connection carries one statement queue, so two tasks interleaving on it would
    interleave their transactions as well.
    """

    def __init__(self, path: Path) -> None:
        self.path = path
        self._connection: aiosqlite.Connection | None = None
        self._lock = asyncio.Lock()

    async def _acquire(self) -> aiosqlite.Connection:
        """Return the shared connection, opening it on first use.

        Callers hold `self._lock`, so exactly one open can be in flight.

        `isolation_level=None` turns off the driver's implicit transaction handling. With a
        connection that is discarded after every query that handling is invisible; with one
        that is kept, a write that raised before its commit would leave a transaction open
        across whatever ran next. Every statement now commits as it runs, and `batch` opens
        and closes the only transaction this adapter ever declares.
        """
        if self._connection is not None:
            return self._connection
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = await aiosqlite.connect(self.path, isolation_level=None)
        connection.row_factory = aiosqlite.Row
        # WAL is what lets a reader work while a writer commits, which matters far more now
        # that readers share one connection with the writer. It is a property of the file,
        # so setting it here is idempotent across restarts.
        await connection.execute("PRAGMA journal_mode = WAL")
        await connection.execute("PRAGMA foreign_keys = ON")
        await connection.execute("PRAGMA busy_timeout = 5000")
        await connection.execute("PRAGMA synchronous = NORMAL")
        self._connection = connection
        return connection

    async def initialize(self, migrations_path: Path) -> None:
        async with self._lock:
            connection = await self._acquire()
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
                    # A migration may toggle pragmas or rebuild a table; restate the
                    # connection-scoped ones so the next one starts from the same state.
                    await connection.execute("PRAGMA foreign_keys = ON")
                    await connection.execute(
                        "INSERT INTO schema_migrations(version, applied_at) "
                        "VALUES (?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
                        (migration.name,),
                    )

    async def close(self) -> None:
        """Release the shared connection. Idempotent, so a double shutdown is harmless."""
        async with self._lock:
            connection, self._connection = self._connection, None
            if connection is not None:
                await connection.close()

    async def execute(self, sql: str, params: Params = ()) -> QueryResult:
        async with self._lock:
            connection = await self._acquire()
            cursor = await connection.execute(sql, params)
            return QueryResult(
                rows_affected=max(cursor.rowcount, 0),
                last_row_id=cursor.lastrowid,
            )

    async def fetch_one(self, sql: str, params: Params = ()) -> dict | None:
        async with self._lock:
            connection = await self._acquire()
            row = await (await connection.execute(sql, params)).fetchone()
            return dict(row) if row else None

    async def fetch_all(self, sql: str, params: Params = ()) -> list[dict]:
        async with self._lock:
            connection = await self._acquire()
            rows = await (await connection.execute(sql, params)).fetchall()
            return [dict(row) for row in rows]

    async def batch(self, statements: list[tuple[str, Params]]) -> list[QueryResult]:
        async with self._lock:
            connection = await self._acquire()
            results: list[QueryResult] = []
            await connection.execute("BEGIN IMMEDIATE")
            try:
                for sql, params in statements:
                    cursor = await connection.execute(sql, params)
                    rows = []
                    if cursor.description is not None:
                        rows = [dict(row) for row in await cursor.fetchall()]
                    results.append(
                        QueryResult(max(cursor.rowcount, 0), cursor.lastrowid, rows)
                    )
                await connection.execute("COMMIT")
                return results
            except Exception:
                # The connection outlives this call, so an abandoned transaction would
                # belong to whichever request ran next. Roll back before letting go of it.
                try:
                    await connection.execute("ROLLBACK")
                except Exception:  # pragma: no cover - nothing was open to roll back
                    pass
                raise
