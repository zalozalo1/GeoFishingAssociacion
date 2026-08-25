import asyncio
from pathlib import Path

import aiosqlite

from geofishing_api.db.base import Params, QueryResult


class SQLiteDatabase:
    """One writer plus a small WAL reader pool, held for the life of the process.

    Opening a connection is not free: a file open, a fresh page cache, and three PRAGMA
    round trips. The previous adapter paid all of that on every single query -- including
    the `current_user` lookup that runs on every authenticated request, so an ordinary feed
    page opened and closed the database a dozen times.

    SQLite admits one writer, so writes and explicit batches share one locked connection.
    WAL does allow independent readers to overlap that writer and one another, which only
    helps when they have independent handles; the bounded reader pool provides those handles
    without returning to one file-open per query.
    """

    def __init__(self, path: Path, read_pool_size: int = 4) -> None:
        if read_pool_size < 1:
            raise ValueError("read_pool_size must be positive")
        self.path = path
        self.read_pool_size = read_pool_size
        self._connection: aiosqlite.Connection | None = None
        self._lock = asyncio.Lock()
        self._reader_init_lock = asyncio.Lock()
        self._readers: asyncio.Queue[aiosqlite.Connection] | None = None
        self._reader_connections: list[aiosqlite.Connection] = []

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
        # WAL is what lets the independent read-pool handles work while this writer commits.
        # It is a property of the file, so setting it here is idempotent across restarts.
        await connection.execute("PRAGMA journal_mode = WAL")
        await connection.execute("PRAGMA foreign_keys = ON")
        await connection.execute("PRAGMA busy_timeout = 5000")
        await connection.execute("PRAGMA synchronous = NORMAL")
        self._connection = connection
        return connection

    async def _ensure_readers(self) -> asyncio.Queue[aiosqlite.Connection]:
        if self._readers is not None:
            return self._readers
        async with self._reader_init_lock:
            if self._readers is not None:
                return self._readers
            self.path.parent.mkdir(parents=True, exist_ok=True)
            queue: asyncio.Queue[aiosqlite.Connection] = asyncio.Queue(self.read_pool_size)
            opened: list[aiosqlite.Connection] = []
            try:
                for _ in range(self.read_pool_size):
                    connection = await aiosqlite.connect(self.path, isolation_level=None)
                    connection.row_factory = aiosqlite.Row
                    await connection.execute("PRAGMA foreign_keys = ON")
                    await connection.execute("PRAGMA busy_timeout = 5000")
                    await connection.execute("PRAGMA synchronous = NORMAL")
                    await connection.execute("PRAGMA query_only = ON")
                    opened.append(connection)
                    queue.put_nowait(connection)
            except Exception:
                for connection in opened:
                    await connection.close()
                raise
            self._reader_connections = opened
            self._readers = queue
            return queue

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
                    script = migration.read_text(encoding="utf-8")
                    # `executescript` otherwise commits each DDL statement independently.
                    # Keep the schema changes and their ledger row in the same explicit
                    # transaction, so an interrupted startup cannot leave an unrecorded
                    # column behind. Schema-specific recovery from the older runner belongs
                    # in an idempotent migration, as 0016 demonstrates for fishing spots.
                    version = migration.name.replace("'", "''")
                    transactional_script = (
                        "BEGIN IMMEDIATE;\n"
                        + script
                        + "\nINSERT INTO schema_migrations(version, applied_at) VALUES ("
                        + f"'{version}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));\nCOMMIT;"
                    )
                    try:
                        await connection.executescript(transactional_script)
                    except Exception:
                        if connection.in_transaction:
                            await connection.execute("ROLLBACK")
                        raise
                    # A migration may toggle pragmas or rebuild a table; restate the
                    # connection-scoped ones so the next one starts from the same state.
                    await connection.execute("PRAGMA foreign_keys = ON")
        # Do not make the first live requests pay to open the pool concurrently.
        await self._ensure_readers()

    async def close(self) -> None:
        """Release the shared connection. Idempotent, so a double shutdown is harmless."""
        async with self._reader_init_lock:
            readers, self._reader_connections = self._reader_connections, []
            self._readers = None
            for reader in readers:
                await reader.close()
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
        readers = await self._ensure_readers()
        connection = await readers.get()
        try:
            row = await (await connection.execute(sql, params)).fetchone()
            return dict(row) if row else None
        finally:
            readers.put_nowait(connection)

    async def fetch_all(self, sql: str, params: Params = ()) -> list[dict]:
        readers = await self._ensure_readers()
        connection = await readers.get()
        try:
            rows = await (await connection.execute(sql, params)).fetchall()
            return [dict(row) for row in rows]
        finally:
            readers.put_nowait(connection)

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
