from dataclasses import dataclass, field
from typing import Any, Protocol

Params = tuple[Any, ...]


@dataclass(slots=True)
class QueryResult:
    rows_affected: int = 0
    last_row_id: int | None = None
    rows: list[dict[str, Any]] = field(default_factory=list)


class Database(Protocol):
    async def execute(self, sql: str, params: Params = ()) -> QueryResult: ...

    async def fetch_one(self, sql: str, params: Params = ()) -> dict[str, Any] | None: ...

    async def fetch_all(self, sql: str, params: Params = ()) -> list[dict[str, Any]]: ...

    async def batch(self, statements: list[tuple[str, Params]]) -> list[QueryResult]: ...

