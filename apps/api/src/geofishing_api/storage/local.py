import asyncio
from pathlib import Path

from geofishing_api.storage.base import StoredObject


def _comparison_path(path: Path) -> Path:
    """Normalize Windows extended-path spelling without changing the path used for I/O."""
    value = str(path)
    if value.startswith("\\\\?\\UNC\\"):
        value = "\\\\" + value[8:]
    elif value.startswith("\\\\?\\"):
        value = value[4:]
    return Path(value)


class LocalPhotoStorage:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        candidate = (self.root / key).resolve()
        root_for_comparison = _comparison_path(self.root)
        candidate_for_comparison = _comparison_path(candidate)
        if root_for_comparison not in candidate_for_comparison.parents:
            raise ValueError("Invalid storage key")
        return candidate

    async def put(self, key: str, body: bytes, content_type: str) -> None:
        path = self._path(key)
        await asyncio.to_thread(path.parent.mkdir, parents=True, exist_ok=True)
        await asyncio.to_thread(path.write_bytes, body)
        await asyncio.to_thread(path.with_suffix(path.suffix + ".type").write_text, content_type)

    async def get(self, key: str) -> StoredObject | None:
        path = self._path(key)
        if not path.is_file():
            return None
        body = await asyncio.to_thread(path.read_bytes)
        type_path = path.with_suffix(path.suffix + ".type")
        content_type = (
            await asyncio.to_thread(type_path.read_text) if type_path.is_file() else "image/jpeg"
        )
        return StoredObject(body, content_type)

    async def delete(self, key: str) -> None:
        path = self._path(key)
        if path.is_file():
            await asyncio.to_thread(path.unlink)
        type_path = path.with_suffix(path.suffix + ".type")
        if type_path.is_file():
            await asyncio.to_thread(type_path.unlink)

    async def delete_many(self, keys: list[str]) -> None:
        for key in keys:
            await self.delete(key)
