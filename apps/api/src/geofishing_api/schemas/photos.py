from datetime import datetime
from uuid import UUID

from geofishing_api.schemas.common import APIModel


class PhotoResponse(APIModel):
    id: UUID
    trip_id: UUID
    catch_id: UUID | None
    content_type: str
    byte_size: int
    captured_at: datetime
    version: int
    updated_at: datetime
