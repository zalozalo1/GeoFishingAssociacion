import asyncio

from geofishing_api.storage.base import StoredObject


class R2S3PhotoStorage:
    """Portable S3 adapter for R2, intended for non-Worker Python runtimes."""

    def __init__(
        self,
        endpoint_url: str,
        access_key_id: str,
        secret_access_key: str,
        bucket: str,
    ) -> None:
        import boto3

        self.bucket = bucket
        self.client = boto3.client(
            "s3",
            endpoint_url=endpoint_url,
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            region_name="auto",
        )

    async def put(self, key: str, body: bytes, content_type: str) -> None:
        await asyncio.to_thread(
            self.client.put_object,
            Bucket=self.bucket,
            Key=key,
            Body=body,
            ContentType=content_type,
        )

    async def get(self, key: str) -> StoredObject | None:
        try:
            result = await asyncio.to_thread(self.client.get_object, Bucket=self.bucket, Key=key)
        except self.client.exceptions.NoSuchKey:
            return None
        body = await asyncio.to_thread(result["Body"].read)
        return StoredObject(body, result.get("ContentType", "application/octet-stream"))

    async def get_range(self, key: str, start: int, length: int) -> StoredObject | None:
        if start < 0 or length < 1:
            raise ValueError("Storage ranges require a non-negative start and positive length")
        try:
            result = await asyncio.to_thread(
                self.client.get_object,
                Bucket=self.bucket,
                Key=key,
                Range=f"bytes={start}-{start + length - 1}",
            )
        except self.client.exceptions.NoSuchKey:
            return None
        body = await asyncio.to_thread(result["Body"].read)
        return StoredObject(body, result.get("ContentType", "application/octet-stream"))

    async def delete(self, key: str) -> None:
        await asyncio.to_thread(self.client.delete_object, Bucket=self.bucket, Key=key)

    async def delete_many(self, keys: list[str]) -> None:
        for start in range(0, len(keys), 1000):
            chunk = keys[start : start + 1000]
            if chunk:
                result = await asyncio.to_thread(
                    self.client.delete_objects,
                    Bucket=self.bucket,
                    Delete={"Objects": [{"Key": key} for key in chunk], "Quiet": True},
                )
                errors = (result or {}).get("Errors") or []
                if errors:
                    # DeleteObjects may report transport-level success while individual
                    # keys failed. Raising lets the caller put the complete idempotent
                    # batch in the orphan ledger instead of permanently losing those keys.
                    raise RuntimeError(f"Object storage failed to delete {len(errors)} object(s)")
