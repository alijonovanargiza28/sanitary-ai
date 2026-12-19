"""Small validated in-memory policy layer; no database or factory policy claims."""

from typing import Literal

from pydantic import BaseModel, Field, model_validator

PPE = Literal["HAIRNET", "MASK", "GLOVES", "PROTECTIVE_COAT", "SAFETY_FOOTWEAR"]
ROOMS = (
    "RAW_MATERIAL_PREPARATION",
    "WASHING_CUTTING",
    "SEASONING_MIXING",
    "PACKAGING",
    "COLD_STORAGE",
    "QUALITY_CONTROL",
)
SUPPORTED = {"HAIRNET", "MASK"}
ALL_PPE: list[PPE] = ["HAIRNET", "MASK", "GLOVES", "PROTECTIVE_COAT", "SAFETY_FOOTWEAR"]


class TrackingPolicy(BaseModel):
    person_confidence: float = Field(default=0.6, gt=0, le=1)
    ppe_confidence: float = Field(default=0.6, gt=0, le=1)
    person_min_area: float = Field(default=0.01, gt=0, le=1)
    duplicate_iou: float = Field(default=0.6, gt=0, le=1)
    duplicate_containment: float = Field(default=0.9, gt=0, le=1)
    match_iou: float = Field(default=0.25, gt=0, le=1)
    match_margin: float = Field(default=0.1, ge=0, le=1)
    ppe_containment: float = Field(default=0.8, gt=0, le=1)
    ppe_max_area_ratio: float = Field(default=0.25, gt=0, le=1)
    ppe_max_height_ratio: float = Field(default=0.35, gt=0, le=1)
    track_hits: int = Field(default=2, ge=2, le=10)
    confirmations: int = Field(default=3, ge=2, le=10)
    track_timeout: float = Field(default=3, gt=0, le=30)
    observation_timeout: float = Field(default=1.5, gt=0, le=10)
    session_timeout: float = Field(default=60, ge=5, le=600)
    max_sessions: int = Field(default=32, ge=1, le=128)
    max_tracks: int = Field(default=32, ge=1, le=64)
    room_requirements: dict[str, list[PPE]] = Field(
        default_factory=lambda: {room: list(ALL_PPE) for room in ROOMS}
    )

    @model_validator(mode="after")
    def validate_rooms(self) -> "TrackingPolicy":
        if set(self.room_requirements) != set(ROOMS):
            raise ValueError(
                "room_requirements must specify exactly the six room codes"
            )
        if any(
            len(set(items)) != len(items) for items in self.room_requirements.values()
        ):
            raise ValueError("Duplicate PPE requirement")
        if self.observation_timeout > self.track_timeout:
            raise ValueError("Observation timeout must not exceed track timeout")
        return self
