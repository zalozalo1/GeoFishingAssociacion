from dataclasses import dataclass
from typing import Protocol


@dataclass(slots=True)
class StoredObject:
    body: bytes
    content_type: str


class PhotoStorage(Protocol):
    async def put(self, key: str, body: bytes, content_type: str) -> None: ...

    async def get(self, key: str) -> StoredObject | None: ...

    async def get_range(self, key: str, start: int, length: int) -> StoredObject | None:
        """Read one bounded byte range without materializing the complete object."""
        ...

    async def delete(self, key: str) -> None: ...

    async def delete_many(self, keys: list[str]) -> None: ...
