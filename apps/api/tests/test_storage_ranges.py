from io import BytesIO
from types import SimpleNamespace

import pytest

from geofishing_api.storage.local import LocalPhotoStorage
from geofishing_api.storage.r2_binding import R2BindingPhotoStorage
from geofishing_api.storage.r2_s3 import R2S3PhotoStorage


async def test_local_storage_reads_only_the_requested_range(tmp_path):
    storage = LocalPhotoStorage(tmp_path / "media")
    await storage.put("users/u/chat/a", b"0123456789", "video/mp4")

    stored = await storage.get_range("users/u/chat/a", 3, 4)

    assert stored is not None
    assert stored.body == b"3456"
    assert stored.content_type == "video/mp4"
    assert await storage.get_range("users/u/chat/missing", 0, 1) is None


@pytest.mark.parametrize(("start", "length"), [(-1, 1), (0, 0), (0, -1)])
async def test_local_storage_rejects_invalid_ranges(tmp_path, start, length):
    storage = LocalPhotoStorage(tmp_path / "media")
    with pytest.raises(ValueError, match="positive length"):
        await storage.get_range("anything", start, length)


async def test_s3_adapter_sends_a_bounded_http_range():
    calls = []

    class NoSuchKey(Exception):
        pass

    class Client:
        exceptions = SimpleNamespace(NoSuchKey=NoSuchKey)

        def get_object(self, **kwargs):
            calls.append(kwargs)
            return {"Body": BytesIO(b"cdef"), "ContentType": "audio/mp4"}

    storage = object.__new__(R2S3PhotoStorage)
    storage.bucket = "private-media"
    storage.client = Client()

    stored = await storage.get_range("users/u/chat/a", 2, 4)

    assert stored is not None
    assert stored.body == b"cdef"
    assert stored.content_type == "audio/mp4"
    assert calls == [
        {
            "Bucket": "private-media",
            "Key": "users/u/chat/a",
            "Range": "bytes=2-5",
        }
    ]


async def test_s3_range_returns_none_for_a_missing_object():
    class NoSuchKey(Exception):
        pass

    class Client:
        exceptions = SimpleNamespace(NoSuchKey=NoSuchKey)

        def get_object(self, **_kwargs):
            raise NoSuchKey

    storage = object.__new__(R2S3PhotoStorage)
    storage.bucket = "private-media"
    storage.client = Client()

    assert await storage.get_range("missing", 0, 1) is None


async def test_s3_bulk_delete_surfaces_per_object_failures_for_deferred_cleanup():
    class Client:
        def delete_objects(self, **_kwargs):
            return {
                "Deleted": [{"Key": "chat-attachments/deleted"}],
                "Errors": [{"Key": "chat-attachments/retry", "Code": "InternalError"}],
            }

    storage = object.__new__(R2S3PhotoStorage)
    storage.bucket = "bucket"
    storage.client = Client()

    with pytest.raises(RuntimeError, match="failed to delete 1 object"):
        await storage.delete_many(["chat-attachments/deleted", "chat-attachments/retry"])


async def test_worker_r2_binding_uses_native_offset_and_length_options():
    calls = []

    class Buffer:
        def to_py(self):
            return b"234"

    class ObjectBody:
        httpMetadata = SimpleNamespace(contentType="video/mp4")

        async def arrayBuffer(self):
            return Buffer()

    class Binding:
        async def get(self, key, options):
            calls.append((key, options))
            return ObjectBody()

    storage = R2BindingPhotoStorage(Binding())

    stored = await storage.get_range("users/u/chat/a", 2, 3)

    assert stored is not None
    assert stored.body == b"234"
    assert stored.content_type == "video/mp4"
    assert calls == [("users/u/chat/a", {"range": {"offset": 2, "length": 3}})]
