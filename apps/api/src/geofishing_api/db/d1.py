from typing import Any

from geofishing_api.db.base import Params, QueryResult


def _python(value: Any) -> Any:
    """Convert a Pyodide JavaScript proxy when running in a Python Worker."""
    if hasattr(value, "to_py"):
        try:
            return value.to_py(dict_converter=dict)
        except TypeError:
            return value.to_py()
    return value


def _result(value: Any) -> QueryResult:
    raw = _python(value)
    if not isinstance(raw, dict):
        raw = {
            "results": _python(getattr(value, "results", [])),
            "meta": _python(getattr(value, "meta", {})),
        }
    meta = raw.get("meta") or {}
    rows = raw.get("results") or []
    return QueryResult(
        rows_affected=int(meta.get("changes", 0) or 0),
        last_row_id=meta.get("last_row_id"),
        rows=[dict(row) for row in rows],
    )


class D1Database:
    """Adapter for Cloudflare's injected D1 Worker binding."""

    def __init__(self, binding: Any) -> None:
        self.binding = binding

    def _statement(self, sql: str, params: Params):
        statement = self.binding.prepare(sql)
        return statement.bind(*params) if params else statement

    async def execute(self, sql: str, params: Params = ()) -> QueryResult:
        return _result(await self._statement(sql, params).run())

    async def fetch_one(self, sql: str, params: Params = ()) -> dict | None:
        rows = (await self.fetch_all(sql, params))
        return rows[0] if rows else None

    async def fetch_all(self, sql: str, params: Params = ()) -> list[dict]:
        return _result(await self._statement(sql, params).run()).rows

    async def batch(self, statements: list[tuple[str, Params]]) -> list[QueryResult]:
        prepared = [self._statement(sql, params) for sql, params in statements]
        raw_results = _python(await self.binding.batch(prepared))
        return [_result(item) for item in raw_results]

