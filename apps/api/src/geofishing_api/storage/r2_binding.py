from typing import Any

from geofishing_api.storage.base import StoredObject


class R2BindingPhotoStorage:
    """Adapter for Cloudflare's injected R2 Worker binding."""

    def __init__(self, binding: Any) -> None:
        self.binding = binding

    async def put(self, key: str, body: bytes, content_type: str) -> None:
        # R2 accepts an ArrayBuffer-compatible Python bytes object through Pyodide FFI.
        options = self._options({"httpMetadata": {"contentType": content_type}})
        await self.binding.put(key, body, options)

    @staticmethod
    def _options(options: dict[str, Any]) -> Any:
        """Convert nested option dictionaries at the Worker FFI boundary."""
        try:
            from js import Object
            from pyodide.ffi import to_js

            return to_js(options, dict_converter=Object.fromEntries)
        except ImportError:  # pragma: no cover - only the Worker imports js/pyodide
            return options

    async def get(self, key: str) -> StoredObject | None:
        obj = await self.binding.get(key)
        if obj is None:
            return None
        buffer = await obj.arrayBuffer()
        body = bytes(buffer.to_py()) if hasattr(buffer, "to_py") else bytes(buffer)
        metadata = getattr(obj, "httpMetadata", None)
        content_type = getattr(metadata, "contentType", None) or "application/octet-stream"
        return StoredObject(body, content_type)

    async def get_range(self, key: str, start: int, length: int) -> StoredObject | None:
        if start < 0 or length < 1:
            raise ValueError("Storage ranges require a non-negative start and positive length")
        obj = await self.binding.get(
            key,
            self._options({"range": {"offset": start, "length": length}}),
        )
        if obj is None:
            return None
        buffer = await obj.arrayBuffer()
        body = bytes(buffer.to_py()) if hasattr(buffer, "to_py") else bytes(buffer)
        metadata = getattr(obj, "httpMetadata", None)
        content_type = getattr(metadata, "contentType", None) or "application/octet-stream"
        return StoredObject(body, content_type)

    async def delete(self, key: str) -> None:
        await self.binding.delete(key)

    async def delete_many(self, keys: list[str]) -> None:
        for start in range(0, len(keys), 1000):
            chunk = keys[start : start + 1000]
            if not chunk:
                continue
            value: Any = chunk
            try:
                from pyodide.ffi import to_js

                value = to_js(chunk)
            except ImportError:  # pragma: no cover - only the Worker imports pyodide
                pass
            await self.binding.delete(value)
