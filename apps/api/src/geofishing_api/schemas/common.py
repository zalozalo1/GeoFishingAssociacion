from pydantic import BaseModel, ConfigDict


class APIModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MessageResponse(APIModel):
    message: str


class ErrorDetail(APIModel):
    code: str
    message: str

