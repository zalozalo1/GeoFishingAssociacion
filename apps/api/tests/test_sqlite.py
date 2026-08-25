import asyncio
from pathlib import Path
from threading import Barrier

from geofishing_api.db.sqlite import SQLiteDatabase


async def test_local_sqlite_reads_use_independent_wal_connections(tmp_path: Path):
    db = SQLiteDatabase(tmp_path / "pool.db", read_pool_size=4)
    await db.initialize(Path(__file__).parents[1] / "migrations")
    barrier = Barrier(4)

    def meet(value: int) -> int:
        barrier.wait(timeout=2)
        return value

    try:
        for connection in db._reader_connections:
            await connection.create_function("meet", 1, meet)
        rows = await asyncio.gather(
            *(db.fetch_one("SELECT meet(?) AS value", (value,)) for value in range(4))
        )
        assert {row["value"] for row in rows if row is not None} == {0, 1, 2, 3}
    finally:
        await db.close()
