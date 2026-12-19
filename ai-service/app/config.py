from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.tracking_policy import TrackingPolicy

SERVICE_ROOT = Path(__file__).resolve().parents[1]
BASELINE_CLASSES = ("hairnet", "mask", "no_hairnet", "no_mask", "person")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=SERVICE_ROOT / ".env", extra="ignore", env_nested_delimiter="__"
    )
    yolo_model_path: Path = SERVICE_ROOT / "models" / "best.pt"
    max_upload_bytes: int = Field(default=5 * 1024 * 1024, ge=1024, le=20 * 1024 * 1024)
    max_image_pixels: int = Field(default=16_000_000, ge=1, le=40_000_000)
    yolo_iou: float = Field(default=0.45, gt=0, le=1)
    tracking: TrackingPolicy = Field(default_factory=TrackingPolicy)
    yolo_confidence: float = Field(default=0.25, gt=0, le=1)
    yolo_image_size: int = Field(default=640, ge=32, le=1280, multiple_of=32)
    yolo_device: str = "cpu"

    @field_validator("yolo_model_path")
    @classmethod
    def local_model_path(cls, value: Path) -> Path:
        path = (SERVICE_ROOT / value).resolve()
        if (
            ":" in str(value)
            or not path.is_relative_to(SERVICE_ROOT)
            or path.suffix != ".pt"
        ):
            raise ValueError("YOLO_MODEL_PATH must be a local .pt file in ai-service")
        return path


@lru_cache
def get_settings() -> Settings:
    return Settings()
